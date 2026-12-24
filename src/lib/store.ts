import { useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { db } from './db'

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

export async function loadSpots() {
  spots = bySeq(await db.spots.toArray())
  loaded = true
  emit()
}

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
const changed = (ids: string[], removed: boolean, at = Date.now()) =>
  db.outbox.bulkPut(ids.map((id) => ({ id, removed, at })))

/** 1件を足す・書き換える */
export async function saveSpot(s: Spot) {
  const next = { ...s, updatedAt: Date.now() }
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.put(next); await changed([next.id], false, next.updatedAt) })
  const i = spots.findIndex((x) => x.id === s.id)
  spots = i < 0 ? bySeq([...spots, next]) : spots.map((x, j) => (j === i ? next : x))
  emit()
  onChange?.(false)
}

/** 1件の一部だけを書き換える */
export async function patchSpot(id: string, patch: Partial<Spot>) {
  const cur = getSpot(id)
  if (cur) await saveSpot({ ...cur, ...patch })
}

const merge = (list: Spot[]) => {
  const byId = new Map(list.map((s) => [s.id, s]))
  const kept = spots.map((s) => { const n = byId.get(s.id); if (n) byId.delete(s.id); return n ?? s })
  spots = bySeq([...kept, ...byId.values()])
}

/** まとめて書き換える（読み込み・都道府県の判定）。updatedAt は呼ぶ側で新しくしておく（新しいほうが同期で勝つ） */
export async function saveSpots(list: Spot[], quiet = false) {
  if (!list.length) return
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.bulkPut(list); await changed(list.map((s) => s.id), false) })
  merge(list)
  emit()
  onChange?.(quiet)
}

export async function removeSpots(ids: string[]) {
  if (!ids.length) return
  await db.transaction('rw', db.spots, db.outbox, async () => { await db.spots.bulkDelete(ids); await changed(ids, true) })
  const gone = new Set(ids)
  spots = spots.filter((s) => !gone.has(s.id))
  emit()
  onChange?.(false)
}

/** バックアップから戻す: 中身を丸ごと置き換える。ログイン中は、ほかの端末にも同じ置き換えが伝わる */
export async function replaceAll(list: Spot[]) {
  const now = Date.now()
  const next = list.map((s) => ({ ...s, updatedAt: now }))
  const keep = new Set(next.map((s) => s.id))
  const gone = spots.filter((s) => !keep.has(s.id)).map((s) => s.id)
  await db.transaction('rw', db.spots, db.outbox, async () => {
    await db.spots.clear(); await db.spots.bulkPut(next)
    await changed(gone, true, now); await changed(next.map((s) => s.id), false, now)
  })
  spots = bySeq([...next])
  emit()
  onChange?.(false)
}

/**
 * この端末のスポットをすべて消す。クラウドに預けた分には触れない
 * （送る控えと、どこまで取り込んだかの印も消すので、ログイン中なら次の同期でクラウドから戻る）
 */
export async function clearLocal() {
  await db.transaction('rw', db.spots, db.outbox, db.meta, async () => {
    await db.spots.clear(); await db.outbox.clear(); await db.meta.bulkDelete(['syncCursor', 'syncUser'])
  })
  spots = []
  emit()
}

/** クラウドから来た変更を、この端末へ書く（送る控えには入れない） */
export async function applyRemote(put: Spot[], del: string[]) {
  if (!put.length && !del.length) return
  await db.transaction('rw', db.spots, async () => { await db.spots.bulkDelete(del); await db.spots.bulkPut(put) })
  const gone = new Set(del)
  spots = spots.filter((s) => !gone.has(s.id))
  merge(put)
  emit()
}

// ---------- 現在地 ----------

export interface Me { lat: number; lng: number }
let me: Me | null = null
const meListeners = new Set<() => void>()
export const useMe = () => useSyncExternalStore((l) => { meListeners.add(l); return () => { meListeners.delete(l) } }, () => me)
export const getMe = () => me

/** 現在地を取る。許可されていなければ null */
export function locate(): Promise<Me | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return }
    navigator.geolocation.getCurrentPosition(
      (p) => { me = { lat: p.coords.latitude, lng: p.coords.longitude }; meListeners.forEach((l) => l()); resolve(me) },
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
