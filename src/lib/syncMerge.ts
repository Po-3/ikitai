import type { Spot } from '../types'
import type { OutboxItem } from './db'
import { placeKey } from './kml'

// 同期の判定。端末の内容・まだ送っていない変更の控え・クラウドから来た行を突き合わせて、
// 「端末へ書くもの」「端末から消すもの」「クラウドへ送るもの」を決める。
// 通信も保存もしない（ここだけを取り出して確かめられるようにしてある）。
//
// 決め方は「あとから変えたほうが勝つ」。スポット1件ごとに、変えた時刻（updatedAt）を比べる。
// 消したスポットは、消した時刻つきの行としてクラウドに残す（行を消すと、別の端末に残っている古い内容が戻ってしまう）。

/** クラウドの1行 */
export interface RemoteRow { id: string; removed: boolean; editedAt: number; data: Spot | null }

export interface MergeResult {
  /** 端末へ書くスポット */
  put: Spot[]
  /** 端末から消す id */
  del: string[]
  /** 送る控えから外す id（クラウドのほうが新しかった・もう同じ内容になっている） */
  drop: string[]
  /** 送る控えに足す id（端末のほうが新しいのに、控えに無かった） */
  push: string[]
}

/** 中身が同じか（項目の並び順は問わない。クラウドから返ってくると、並びが変わっているため） */
const sameSpot = (a: Spot, b: Spot): boolean =>
  ([...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof Spot)[]).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))

const hasPref = (s: Spot | null | undefined) => !!s?.pref && s.pref !== '00'

/** ふだんの同期: 前回のあとにクラウドで変わった行を取り込む */
export function mergePull(local: Map<string, Spot>, outbox: Map<string, OutboxItem>, rows: RemoteRow[]): MergeResult {
  const out: MergeResult = { put: [], del: [], drop: [], push: [] }
  for (const r of rows) {
    const cur = local.get(r.id)
    const ob = outbox.get(r.id)
    // この端末で消したスポット
    if (ob?.removed && !cur) {
      // 消したあとに、別の端末で書き換えられていたら、そちらを生かす
      if (!r.removed && r.data && r.editedAt > ob.at) { out.put.push(r.data); out.drop.push(r.id) }
      // クラウドでも消えているなら、もう送らなくてよい
      else if (r.removed) out.drop.push(r.id)
      continue
    }
    if (r.removed || !r.data) {
      // 別の端末で消された。こちらで、そのあとに書き換えていなければ消す
      if (cur && cur.updatedAt <= r.editedAt) { out.del.push(r.id); if (ob) out.drop.push(r.id) }
      else if (cur && !ob) out.push.push(r.id)
      continue
    }
    if (!cur || cur.updatedAt < r.editedAt) {
      out.put.push(r.data)
      if (ob) out.drop.push(r.id)
    } else if (cur.updatedAt === r.editedAt) {
      // 同じ版。都道府県だけは、端末ごとに自動で調べて足すので、こちらに無ければもらう
      if (!hasPref(cur) && hasPref(r.data)) out.put.push({ ...(ob ? cur : r.data), pref: r.data.pref })
      // 2つの端末で、変えた時刻がぴったり同じだったとき。クラウドに残ったほうにそろえる（食い違ったままにしない）
      else if (!ob && !sameSpot(cur, { ...r.data, pref: cur.pref })) out.put.push({ ...r.data, ...(hasPref(r.data) || !cur.pref ? {} : { pref: cur.pref }) })
    } else if (!ob) {
      out.push.push(r.id)
    }
  }
  return out
}

/** メモは、読み込んだときのまま（kmlMemo と同じ）なら「書き換えていない」とみなす */
const memoEdited = (s: Spot) => s.kmlMemo != null && s.memo !== s.kmlMemo
/** アプリで何かを決めた跡があるか（メモの書き換え・レイヤの移動・見直しでの選択） */
const decided = (s: Spot) => memoEdited(s) || !!s.kmlRegion || !!s.layerOk || !!s.dupOk || !!s.mergedKeys?.length

/**
 * 同じ場所のスポットが、端末とクラウドに別々の id で入っていたとき、1件にまとめる。
 * （同じKMLを、2つの端末でそれぞれ読み込んでからログインしたとき）
 * id と並び順はクラウドのものを使う。中身は新しいほうを使うが、メモは「書き換えたほう」を優先する
 * （都道府県を自動で調べただけで時刻が新しくなった側に、手で書いたメモが負けないように）
 */
function mergeSamePlace(l: Spot, r: RemoteRow): { spot: Spot; changed: boolean } {
  const rd = r.data!
  // 端末のほうが新しくても、端末側が読み込んだままで、クラウド側にアプリで決めたことがあれば、クラウドを元にする
  // （あとから読み込んだだけの端末が、ほかの端末で決めたレイヤやまとめを消してしまわないように）
  const base = l.updatedAt > r.editedAt && (decided(l) || !decided(rd)) ? l : rd
  let memo = base.memo
  if (l.memo !== rd.memo) {
    if (memoEdited(l) && !memoEdited(rd)) memo = l.memo
    else if (memoEdited(rd) && !memoEdited(l)) memo = rd.memo
  }
  const pref = hasPref(base) ? base.pref : hasPref(l) ? l.pref : rd.pref
  const spot: Spot = { ...base, id: r.id, seq: rd.seq, memo, ...(pref ? { pref } : {}) }
  // クラウドの内容と変わったか（変わったら、新しい版としてクラウドへ送る）
  const same = (['name', 'memo', 'region', 'genre', 'pref', 'lat', 'lng', 'kmlRegion', 'layerOk', 'dupOk'] as const).every((k) => spot[k] === rd[k])
    && JSON.stringify(spot.mergedKeys ?? []) === JSON.stringify(rd.mergedKeys ?? [])
  return { spot: same ? { ...rd, id: r.id } : { ...spot, updatedAt: Math.max(Date.now(), r.editedAt + 1) }, changed: !same }
}

/** マイマップのピンごとの鍵。アプリで登録したもの（鍵なし）は、名前と位置 */
const pinKey = (s: Spot) => s.kmlKey ?? placeKey(s.name, s.lat, s.lng)

/**
 * はじめての同期（この端末を、このログインと初めてつなぐとき）。クラウドの全部の行を受け取って突き合わせる。
 * - id が同じもの: あとから変えたほうが勝つ（ふだんの同期と同じ）
 * - id が違っても、名前と位置が同じもの: 同じスポットとして1件にまとめる
 * - 端末にしか無いもの: クラウドへ送る
 * - クラウドにしか無いもの: 端末へ書く
 */
export function mergeFirst(localList: Spot[], outbox: Map<string, OutboxItem>, rows: RemoteRow[]): MergeResult {
  const remoteById = new Map(rows.map((r) => [r.id, r]))
  const localIds = new Set(localList.map((s) => s.id))
  // 端末に同じ id が無い、生きている行を、鍵で引けるようにする。
  // マイマップには「同じ名前・同じ位置」のピンが複数あることがある（2026-12 の実データで15組）。
  // 1つの鍵に1行しか持たないと、2つ目が「端末にしか無い」扱いになって二重に登録されるので、
  // 鍵ごとに全部を並べて持ち、1行は1回だけ使う。
  const pool = rows.filter((r) => !r.removed && r.data && !localIds.has(r.id))
  const index = (keyOf: (s: Spot) => string) => {
    const m = new Map<string, RemoteRow[]>()
    for (const r of pool) {
      const k = keyOf(r.data as Spot)
      const list = m.get(k)
      if (list) list.push(r); else m.set(k, [r])
    }
    return m
  }
  // まずマイマップのピンごとの鍵（同じ場所の2つ目以降は #2 … が付く）で突き合わせ、残りを名前と位置で突き合わせる
  const byPin = index(pinKey)
  const byPlace = index((d) => placeKey(d.name, d.lat, d.lng))
  const claimed = new Set<string>()
  const take = (m: Map<string, RemoteRow[]>, k: string) => m.get(k)?.find((r) => !claimed.has(r.id))
  const match = new Map<string, RemoteRow>()
  const pending = localList.filter((l) => !remoteById.has(l.id))
  for (const l of pending) {
    const r = take(byPin, pinKey(l))
    if (r) { claimed.add(r.id); match.set(l.id, r) }
  }
  for (const l of pending) {
    if (match.has(l.id)) continue
    const r = take(byPlace, placeKey(l.name, l.lat, l.lng))
    if (r) { claimed.add(r.id); match.set(l.id, r) }
  }

  const mergedKeys = new Set<string>()
  for (const r of rows) if (!r.removed) for (const k of r.data?.mergedKeys ?? []) mergedKeys.add(k)

  const out: MergeResult = { put: [], del: [], drop: [], push: [] }
  const local = new Map<string, Spot>()
  for (const l of localList) {
    if (remoteById.has(l.id)) { local.set(l.id, l); continue }
    const r = match.get(l.id)
    if (r) {
      // 同じ場所。クラウドの id に寄せる（端末の古い id は消す。クラウドには無い id なので、消したことは送らない）
      const m = mergeSamePlace(l, r)
      out.del.push(l.id); out.drop.push(l.id)
      out.put.push(m.spot)
      if (m.changed) out.push.push(r.id)
      continue
    }
    // ほかの端末で「1件にまとめた」ピン。この端末からも消す（クラウドには無い id なので、消したことは送らない）
    if (l.kmlKey && mergedKeys.has(l.kmlKey)) { out.del.push(l.id); out.drop.push(l.id); continue }
    // 端末にしか無い
    local.set(l.id, l)
    out.push.push(l.id)
  }

  // 残り（id が同じもの・クラウドにしか無いもの・消した印）は、ふだんの同期と同じ決め方
  const rest = mergePull(local, outbox, rows.filter((r) => !claimed.has(r.id)))
  const push = new Set([...out.push, ...rest.push])
  // id が同じで端末のほうが新しいものは、送る控えに無くても送る
  return { put: [...out.put, ...rest.put], del: [...out.del, ...rest.del], drop: [...out.drop, ...rest.drop], push: [...push] }
}
