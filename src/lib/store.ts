import { useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { db, type OutboxItem } from './db'
import type { MergeResult } from './syncMerge'

// スポットの一覧。起動時に端末の保存分を全部読み込み、以後は画面とDBを同時に書き換える。
// 数千件・1件あたり数百バイトなので、全部メモリに載せて検索や並べ替えをそのまま行う。

let spots: Spot[] = []
let loaded = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export const useSpots = () => useSyncExternalStore(subscribe, () => spots)
export const useLoaded = () => useSyncExternalStore(subscribe, () => loaded)
export const getSpots = () => spots
export const getSpot = (id: string) => spots.find((s) => s.id === id)

// 保存先（IndexedDB）からは通し番号の順で返ってきて、登録した順にはならない。
// 並び順（seq）で揃えておく。書き出しはこの順で並べるので、マイマップのレイヤの中の順番が保たれる。
// seq が同じとき（別々の端末で同時に登録した）は、どの端末でも同じ順になるよう id で決める
const bySeq = (list: Spot[]) => list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

let failed = false
/** 保存場所を開けず、スポットを読み込めなかったか */
export const useLoadFailed = () => useSyncExternalStore(subscribe, () => failed)

export async function loadSpots() {
  try {
    spots = bySeq(await db.spots.toArray())
    loaded = true
    failed = false
  } catch { failed = !loaded }
  emit()
}

// ---------- 同時に開いている、もう1つの画面 ----------
// ホーム画面のアプリとブラウザ、2つのタブなどは、保存場所が同じでも、画面の中の一覧は別々に持っている。
// 片方で変えたら知らせて、もう片方も読み直す（古い一覧のまま書き換えて、相手の変更を消さないように）
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('ikitai')
let reloadTimer = 0
if (channel) channel.onmessage = () => {
  window.clearTimeout(reloadTimer)
  reloadTimer = window.setTimeout(() => { if (loaded) void loadSpots() }, 100)
}
const tellOthers = () => { try { channel?.postMessage(1) } catch { /* 知らせられないだけ */ } }

/**
 * 変えた時刻。端末の時計が遅れていても、いまの内容より必ず新しくする
 * （時計の進んだ端末で変えたスポットをこちらで直したとき、「古い変更」とみなされて消えないように）
 */
const stamp = (cur: { updatedAt: number } | undefined, at = Date.now()) => Math.max(at, (cur?.updatedAt ?? 0) + 1)

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

// ---------- クラウドへ送る控え ----------
// この端末で変えた・消したスポットの id を控えておき、同期のときにまとめて送る（lib/sync.ts）。
// ログインしていない間も控える（あとでログインしたときに、消した分が伝わるように）。

let onChange: ((quiet: boolean) => void) | null = null
/**
 * この端末でスポットを変えたときに呼ぶ処理（同期を少し待ってから走らせる）を登録する。
 * quiet は、利用者の操作ではない書き換え（都道府県の自動判定）。画面に「同期しています」を出さない
 */
export const onLocalChange = (fn: (quiet: boolean) => void) => { onChange = fn }
const changed = (list: { id: string; at: number }[], removed: boolean) =>
  db.outbox.bulkPut(list.map(({ id, at }) => ({ id, removed, at })))

/** 1件を足す・書き換える */
export async function saveSpot(s: Spot) {
  const next = { ...s, updatedAt: Math.max(stamp(s), stamp(getSpot(s.id))) }
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.put(next); await changed([{ id: next.id, at: next.updatedAt }], false) })
  const i = spots.findIndex((x) => x.id === s.id)
  spots = i < 0 ? bySeq([...spots, next]) : spots.map((x, j) => (j === i ? next : x))
  emit()
  tellOthers()
  onChange?.(false)
}

/** 1件の一部だけを書き換える。もう消されていたら false */
export async function patchSpot(id: string, patch: Partial<Spot>): Promise<boolean> {
  const cur = getSpot(id)
  if (!cur) return false
  await saveSpot({ ...cur, ...patch })
  return true
}

const merge = (list: Spot[]) => {
  const byId = new Map(list.map((s) => [s.id, s]))
  const kept = spots.map((s) => { const n = byId.get(s.id); if (n) byId.delete(s.id); return n ?? s })
  spots = bySeq([...kept, ...byId.values()])
}

/** まとめて書き換える（読み込み・見直し）。updatedAt は呼ぶ側で新しくしておく（新しいほうが同期で勝つ） */
export async function saveSpots(input: Spot[]) {
  if (!input.length) return
  const cur = new Map(spots.map((s) => [s.id, s]))
  const list = input.map((s) => ({ ...s, updatedAt: stamp(cur.get(s.id), s.updatedAt) }))
  const now = Date.now()
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.bulkPut(list); await changed(list.map((s) => ({ id: s.id, at: now })), false) })
  merge(list)
  emit()
  tellOthers()
  onChange?.(false)
}

/**
 * 自動で調べた都道府県を書く。書く時点の内容に、都道府県だけを足す
 * （調べている間に書き換えたメモを古い内容で上書きしたり、消したスポットを戻したりしない）。
 * 利用者が変えたものではないので、変えた時刻（updatedAt）は動かさない
 */
export async function savePrefs(found: Map<string, string>) {
  if (!found.size) return
  const list: Spot[] = []
  const now = Date.now()
  await db.transaction('rw', db.spots, db.outbox, async () => {
    for (const s of await db.spots.bulkGet([...found.keys()])) {
      // 手で直してあるもの（調べている間に都道府県が入った）は上書きしない
      if (s && (!s.pref || s.pref === '00')) list.push({ ...s, pref: found.get(s.id)! })
    }
    await db.spots.bulkPut(list)
    await changed(list.map((s) => ({ id: s.id, at: now })), false)
  })
  if (!list.length) return
  merge(list)
  emit()
  tellOthers()
  onChange?.(true)
}

export async function removeSpots(ids: string[]) {
  if (!ids.length) return
  const cur = new Map(spots.map((s) => [s.id, s]))
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.bulkDelete(ids); await changed(ids.map((id) => ({ id, at: stamp(cur.get(id)) })), true) })
  const gone = new Set(ids)
  spots = spots.filter((s) => !gone.has(s.id))
  emit()
  tellOthers()
  onChange?.(false)
}

/** バックアップから戻す: 中身を丸ごと置き換える。ログイン中は、ほかの端末にも同じ置き換えが伝わる */
export async function replaceAll(list: Spot[]) {
  const cur = new Map(spots.map((s) => [s.id, s]))
  const next = list.map((s) => ({ ...s, updatedAt: stamp(cur.get(s.id)) }))
  const keep = new Set(next.map((s) => s.id))
  const gone = spots.filter((s) => !keep.has(s.id)).map((s) => ({ id: s.id, at: stamp(s) }))
  await db.transaction('rw', db.spots, db.outbox, async () => {
    await db.spots.clear(); await db.spots.bulkPut(next)
    await changed(gone, true); await changed(next.map((s) => ({ id: s.id, at: s.updatedAt })), false)
  })
  spots = bySeq([...next])
  emit()
  tellOthers()
  onChange?.(false)
}

/**
 * この端末のスポットをすべて消す。クラウドに預けた分には触れない
 * （送る控えと、どこまで取り込んだかの印も消すので、ログイン中なら次の同期でクラウドから戻る）
 */
let cleared = 0
/** 端末の中身を消した回数。同期の途中で消されたことに気づくために使う */
export const clearCount = () => cleared
export async function clearLocal() {
  cleared++
  await db.transaction('rw', db.spots, db.outbox, db.meta, async () => {
    await db.spots.clear(); await db.outbox.clear(); await db.meta.bulkDelete(['syncCursor', 'syncUser'])
  })
  spots = []
  emit()
  tellOthers()
}

/**
 * クラウドから来た変更を、この端末へ書く。decide に、保存してある内容と送る控えを渡して、書くものを決めてもらう。
 * 読む・決める・書くを切れ目なく行い、その間に利用者が変えたものを、上書きしたり控えから落としたりしない
 */
export async function applyRemote(decide: (local: Spot[], outbox: Map<string, OutboxItem>) => MergeResult) {
  const { put, del } = await db.transaction('rw', db.spots, db.outbox, async () => {
    const outbox = new Map((await db.outbox.toArray()).map((o) => [o.id, o]))
    const m = decide(bySeq(await db.spots.toArray()), outbox)
    await db.spots.bulkDelete(m.del); await db.spots.bulkPut(m.put)
    await db.outbox.bulkDelete(m.drop)
    const dropped = new Set(m.drop)
    await changed(m.push.filter((id) => !outbox.has(id) || dropped.has(id)).map((id) => ({ id, at: Date.now() })), false)
    return m
  })
  if (!put.length && !del.length) return
  const gone = new Set(del)
  spots = spots.filter((s) => !gone.has(s.id))
  merge(put)
  emit()
  tellOthers()
}

// ---------- 現在地 ----------

export interface Me { lat: number; lng: number }
let me: Me | null = null
const meListeners = new Set<() => void>()
export const useMe = () => useSyncExternalStore((l) => { meListeners.add(l); return () => { meListeners.delete(l) } }, () => me)
export const getMe = () => me
let meAt = 0
/** 現在地を最後に取ってからの時間（ミリ秒） */
export const meAge = () => Date.now() - meAt

/** 現在地を取る。許可されていなければ null */
export function locate(): Promise<Me | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return }
    navigator.geolocation.getCurrentPosition(
      (p) => { me = { lat: p.coords.latitude, lng: p.coords.longitude }; meAt = Date.now(); meListeners.forEach((l) => l()); resolve(me) },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  })
}

/** すでに許可済みのときだけ、たずねずに現在地を取る（起動時用。初回から許可の窓を出さない） */
export async function locateIfAllowed() {
  try {
    const st = await navigator.permissions?.query({ name: 'geolocation' })
    if (st?.state === 'granted') await locate()
  } catch { /* 権限の問い合わせに対応していない端末 */ }
}
