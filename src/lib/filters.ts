import { useMemo, useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { distSq } from './geo'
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
/** 検索語・地方などで絞っている数（「絞り込み」ボタンの数字） */
export const activeCount = (f: Filters) => [f.region, f.pref, f.genre].filter(Boolean).length

// 検索文字列の正規化：全半角ゆらぎ（NFKC）＋大文字小文字＋カタカナ→ひらがな（マンホールのアプリと同じ規則）
export function normalizeQuery(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60)).trim()
}

// スポットごとの検索対象（名前・メモ・都道府県・地方・ジャンル）。中身が変わるまで作り直さない
const hayCache = new WeakMap<Spot, string>()
function haystack(s: Spot): string {
  let h = hayCache.get(s)
  if (h == null) {
    h = normalizeQuery([s.name, s.memo, s.pref ? PREF_NAMES[s.pref] ?? '' : '', s.region, s.genre ?? ''].join('\n'))
    hayCache.set(s, h)
  }
  return h
}

export function applyFilters(spots: Spot[], f: Filters, me: Me | null): Spot[] {
  const tokens = normalizeQuery(f.q).split(/\s+/).filter(Boolean)
  const out = spots.filter((s) => {
    if (f.region && s.region !== f.region) return false
    if (f.pref && s.pref !== f.pref) return false
    if (f.genre && (f.genre === '未分類' ? !!s.genre : s.genre !== f.genre)) return false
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
    out.sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''))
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
