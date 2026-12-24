import type { Spot } from '../types'
import { distSq } from './geo'
import { getSpots, removeSpots, saveSpots } from './store'

// 同じ名前・同じ場所のスポットを見つけて、1件にまとめるか、別のものとして残すかを選べるようにする。
// マイマップには、同じ名前・同じ位置のピンが2つ入っていることがある（2026-12 の実データで15組）。
// ここで選ぶまで、何も書き換えない。

// 約100m。登録のときの「同じ場所」と同じ基準（lib/placeSearch.ts）
const SAME_PLACE = (0.1 / 111.32) ** 2
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

export interface DupGroup {
  /** 組の印（入っているスポットの id を並べたもの） */
  id: string
  /** 並び順（マイマップの中の順番）で並べたスポット */
  spots: Spot[]
  /** いちばん離れた2つの距離（度の二乗）。0 なら、位置がまったく同じ */
  spread: number
  /** メモとレイヤが、すべて同じか */
  identical: boolean
}

const signature = (list: Spot[]) => list.map((s) => s.id).sort().join(',')

/** 同じ名前で、同じ場所（約100m以内）にあるスポットの組。「別のものとして残す」と決めた組は出さない */
export function findDupGroups(spots: Spot[] = getSpots()): DupGroup[] {
  const byName = new Map<string, Spot[]>()
  for (const s of spots) {
    const n = norm(s.name)
    if (!n) continue
    const list = byName.get(n)
    if (list) list.push(s); else byName.set(n, [s])
  }
  const out: DupGroup[] = []
  for (const list of byName.values()) {
    if (list.length < 2) continue
    // 近いもの同士をつないで、組に分ける
    const parent = list.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (distSq(list[i], list[j]) < SAME_PLACE) parent[find(i)] = find(j)
    }
    const clusters = new Map<number, Spot[]>()
    list.forEach((s, i) => { const r = find(i); const c = clusters.get(r); if (c) c.push(s); else clusters.set(r, [s]) })
    for (const c of clusters.values()) {
      if (c.length < 2) continue
      const id = signature(c)
      if (c.every((s) => s.dupOk === id)) continue
      const sorted = [...c].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
      let spread = 0
      for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) spread = Math.max(spread, distSq(sorted[i], sorted[j]))
      out.push({ id, spots: sorted, spread, identical: sorted.every((s) => s.memo === sorted[0].memo && s.region === sorted[0].region) })
    }
  }
  return out.sort((a, b) => a.spots[0].seq - b.spots[0].seq)
}

/** メモをつなげる（同じ内容は1回だけ） */
export const joinMemos = (list: Spot[]) => [...new Set(list.map((s) => s.memo.trim()).filter(Boolean))].join('\n\n')

/**
 * 組を1件にまとめる。keepId のスポットを残して、ほかを消す。memo を渡すと、残すスポットのメモを書き換える。
 * 消したマイマップ側のピンの鍵を、残したスポットに覚えさせる（KMLの読み込み直しや、ほかの端末の同期で戻ってこないように）。
 */
export async function mergeGroup(group: Spot[], keepId: string, memo?: string) {
  const cur = new Map(getSpots().map((s) => [s.id, s]))
  const keep = cur.get(keepId)
  if (!keep) return
  const gone = group.filter((s) => s.id !== keepId && cur.has(s.id)).map((s) => cur.get(s.id)!)
  const keys = new Set(keep.mergedKeys ?? [])
  for (const g of gone) {
    if (g.kmlKey) keys.add(g.kmlKey)
    for (const k of g.mergedKeys ?? []) keys.add(k)
  }
  if (keep.kmlKey) keys.delete(keep.kmlKey)
  const next: Spot = { ...keep, ...(memo != null ? { memo } : {}), updatedAt: Date.now() }
  if (keys.size) next.mergedKeys = [...keys]; else delete next.mergedKeys
  delete next.dupOk
  await saveSpots([next])
  await removeSpots(gone.map((s) => s.id))
}

/** 組を、別のものとして残す（次から、見直しに出さない） */
export async function keepGroup(group: Spot[]) {
  const cur = new Map(getSpots().map((s) => [s.id, s]))
  const live = group.filter((s) => cur.has(s.id)).map((s) => cur.get(s.id)!)
  const id = signature(live)
  const now = Date.now()
  await saveSpots(live.map((s) => ({ ...s, dupOk: id, updatedAt: now })))
}

/** 見直しで選んだことを、元に戻す（消したスポットも、元の内容で戻す） */
export async function restoreGroup(before: Spot[]) {
  const cur = new Map(getSpots().map((s) => [s.id, s]))
  const now = Date.now()
  // 都道府県は、見直しの間に調べ終わっていれば、そちらを残す
  await saveSpots(before.map((b) => ({ ...b, pref: b.pref ?? cur.get(b.id)?.pref, updatedAt: now })))
}
