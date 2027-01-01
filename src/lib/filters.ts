import { useMemo, useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { distSq } from './geo'
import { genreOf } from './genre'
import { PREF_NAMES } from './prefNames'
import { useMe, useSpots, type Me } from './store'

// 検索と絞り込み。地図とリストで同じ条件を使う（リストで絞ると、地図の点も同じものだけになる）。

export type Sort = 'new' | 'near' | 'name'
export interface Filters { q: string; region: string; pref: string; genre: string; sort: Sort }

const initial: Filters = { q: '', region: '', pref: '', genre: '', sort: 'new' }
let filters = initial
const listeners = new Set<() => void>()
export const useFilters = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => filters)
export const getFilters = () => filters
export function setFilters(patch: Partial<Filters>) {
  filters = { ...filters, ...patch }
  listeners.forEach((l) => l())
}
export const resetFilters = () => setFilters({ q: '', region: '', pref: '', genre: '' })
/** 地方・都道府県・ジャンルだけを外す（検索の言葉は残す） */
export const clearFacets = () => setFilters({ region: '', pref: '', genre: '' })
/** 地方・都道府県・ジャンルで絞っている数 */
export const activeCount = (f: Filters) => [f.region, f.pref, f.genre].filter(Boolean).length

// 検索文字列の正規化：全半角ゆらぎ（NFKC）＋大文字小文字＋カタカナ→ひらがな（マンホールのアプリと同じ規則）
export function normalizeQuery(s: string): string {
  return fold(s).trim()
}
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))

/** 検索の言葉を、空白で区切った並びにする */
export const queryTokens = (q: string): string[] => normalizeQuery(q).split(/\s+/).filter(Boolean)

/** 文の中で、検索の言葉に当たった範囲（元の文の位置）。重なりはまとめて、前から順に返す */
export function findMatches(text: string, tokens: string[]): [number, number][] {
  if (!tokens.length || !text) return []
  // 揃えた文は元と長さが変わることがあるので（㈱ → (株) など）、1文字ずつ揃えて元の位置を控える
  let folded = ''
  const from: number[] = []
  for (let i = 0; i < text.length; i++) { const c = fold(text[i]); folded += c; for (let k = 0; k < c.length; k++) from.push(i) }
  const hits: [number, number][] = []
  for (const t of tokens) for (let i = folded.indexOf(t); i >= 0; i = folded.indexOf(t, i + t.length)) hits.push([from[i], from[i + t.length - 1] + 1])
  hits.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const h of hits) { const last = out[out.length - 1]; if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]); else out.push([...h]) }
  return out
}

// 文字の種類。種類が変わるところを、言葉の切れ目とみなす
const kindOf = (ch: string | undefined) => !ch ? '' : /[ァ-ヺー]/.test(ch) ? 'kata' : /[ぁ-ゖ]/.test(ch) ? 'hira' : /[a-z0-9]/i.test(ch) ? 'latin' : /[\u3400-\u9fff々]/.test(ch) ? 'kanji' : ''

/** 検索の言葉が、名前にどれだけしっかり当たっているか。大きいほど先に出す。
 *  言葉ごとに、名前の中の言葉の頭に当たれば2（「喫茶ベル」の「ベル」）、途中なら1（「ラベル」）、メモなどだけなら0。
 *  ひらがなとカタカナを区別しないので、「ベル」はメモの「食べる」「選べる」にも当たる。それらに埋もれないようにする */
export function nameRank(name: string, tokens: string[]): number {
  // カタカナの言葉に形の同じひらがな（へ・べ・ぺ）が混ざった名前は、カタカナに揃えてから切れ目を見る
  const n = name.normalize('NFKC').replace(/([ァ-ヺー])([へべぺ])/g, (_, a: string, b: string) => a + String.fromCharCode(b.charCodeAt(0) + 0x60))
  let rank = 0
  for (const t of tokens) {
    const hits = findMatches(n, [t])
    if (hits.length) rank += hits.some(([i]) => !kindOf(n[i - 1]) || kindOf(n[i - 1]) !== kindOf(n[i])) ? 2 : 1
  }
  return rank
}

// スポットごとの検索対象（名前・メモ・都道府県・地方・ジャンル）。中身が変わるまで作り直さない
const hayCache = new WeakMap<Spot, string>()
function haystack(s: Spot): string {
  let h = hayCache.get(s)
  if (h == null) {
    h = normalizeQuery([s.name, s.memo, s.pref ? PREF_NAMES[s.pref] ?? '' : '', s.region, genreOf(s) ?? ''].join('\n'))
    hayCache.set(s, h)
  }
  return h
}

export function applyFilters(spots: Spot[], f: Filters, me: Me | null): Spot[] {
  const tokens = queryTokens(f.q)
  const out = spots.filter((s) => {
    if (f.region && s.region !== f.region) return false
    if (f.pref && s.pref !== f.pref) return false
    if (f.genre && (genreOf(s) ?? '未分類') !== f.genre) return false
    if (tokens.length) { const h = haystack(s); if (!tokens.every((t) => h.includes(t))) return false }
    return true
  })
  if (f.sort === 'near' && me) {
    const d = new Map(out.map((s) => [s, distSq(me, s)]))
    out.sort((a, b) => d.get(a)! - d.get(b)!)
  } else if (f.sort === 'name') {
    out.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
  } else {
    // 登録の新しい順（日付が読み取れなかったものは後ろ）
    // 同じ日のものは、あとから登録したほう（マイマップのレイヤでは、下にあるほう）を先にする
    out.sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? '') || b.seq - a.seq)
  }
  // 検索中は、名前に当たったものを先にする（同じ当たり方の中では、上の並び順のまま）
  if (tokens.length) {
    const r = new Map(out.map((s) => [s, nameRank(s.name, tokens)]))
    out.sort((a, b) => r.get(b)! - r.get(a)!)
  }
  return out
}

/** いまの条件に合うスポット（並べ替え済み） */
export function useFiltered(): Spot[] {
  const spots = useSpots()
  const f = useFilters()
  const me = useMe()
  return useMemo(() => applyFilters(spots, f, me), [spots, f, me])
}
