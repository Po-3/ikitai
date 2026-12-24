import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { activeCount, queryTokens, resetFilters, useFilters } from '../lib/filters'
import { distSq, fmtDist } from '../lib/geo'
import { genreOf } from '../lib/genre'
import { fmtDate, memoPreview } from '../lib/memoParse'
import { MIN_QUERY } from '../lib/placeSearch'
import { PREF_NAMES } from '../lib/prefNames'
import { useMe } from '../lib/store'
import type { Spot } from '../types'
import GenreIcon from './GenreIcon'
import Highlight, { snippet } from './Highlight'

const PAGE = 80

function Row({ s, dist, current, tokens, onPick }: { s: Spot; dist?: string; current: boolean; tokens: string[]; onPick: (id: string) => void }) {
  const place = s.pref && s.pref !== '00' ? PREF_NAMES[s.pref] : s.region
  const memo = memoPreview(s.memo, s.addedAt)
  return (
    <li>
      <button
        onClick={() => onPick(s.id)}
        aria-current={current || undefined}
        className={`w-full text-left pl-3 pr-4 py-3 flex gap-3 border-b border-ink-line active:bg-ink-card hover:bg-ink-card ${current ? 'bg-ink-card' : ''}`}
      >
        <GenreIcon genre={genreOf(s)} className="w-9 h-9 mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 font-semibold leading-snug break-words"><Highlight text={s.name} tokens={tokens} /></span>
            {dist && <span className="shrink-0 text-xs font-medium text-ink-muted tabular-nums">{dist}</span>}
          </span>
          <span className="block text-xs text-ink-muted mt-0.5">{[place, s.addedAt && fmtDate(s.addedAt)].filter(Boolean).join(' ・ ')}</span>
          {memo && <span className="text-sm text-ink-muted mt-1 line-clamp-2 break-words"><Highlight text={snippet(memo, tokens)} tokens={tokens} /></span>}
        </span>
      </button>
    </li>
  )
}

// 見ていた位置。タブを移って戻ってきたときに、先頭からやり直しにならないように覚えておく
const remembered = new Map<string, { key: unknown; limit: number; top: number }>()

/**
 * スポットの一覧。スマホの「リスト」・地図の「この範囲」と、パソコンの地図の横の一覧で同じものを使う。
 * 数千件を一度に並べると重いので、下まで来たら続きを出す。
 */
export default function SpotList({ list, onPick, selectedId, header, resetKey, remember, from, empty, onSearchMap }: {
  list: Spot[]
  onPick: (id: string) => void
  selectedId?: string | null
  /** 一覧の先頭に出すもの（パソコンでは、未登録の場所の候補） */
  header?: ReactNode
  /** これが変わったら、先頭から出し直す（絞り込みの条件） */
  resetKey?: unknown
  /** 見ていた位置を覚えておくときの名前 */
  remember?: string
  /** 距離の基準。無ければ現在地 */
  from?: { lat: number; lng: number } | null
  /** 1件も無いときに、案内の代わりに出すもの */
  empty?: ReactNode
  /** 登録の中に無かった言葉を、地図で探す（スマホの「リスト」用） */
  onSearchMap?: () => void
}) {
  const me = useMe()
  const base = from ?? me
  const f = useFilters()
  const tokens = useMemo(() => queryTokens(f.q), [f.q])
  const back = remember ? remembered.get(remember) : undefined
  const restore = back && back.key === resetKey ? back : undefined
  const [limit, setLimit] = useState(restore?.limit ?? PAGE)
  const more = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => { if (restore) scroller.current?.scrollTo({ top: restore.top }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useRef(resetKey)
  useEffect(() => {
    if (seen.current === resetKey) return
    seen.current = resetKey
    setLimit(PAGE)
    scroller.current?.scrollTo({ top: 0 })
  }, [resetKey])

  useEffect(() => {
    const el = more.current
    if (!el) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setLimit((n) => n + PAGE) }, { root: scroller.current, rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [list.length > limit]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={scroller}
      onScroll={remember ? (e) => remembered.set(remember, { key: resetKey, limit, top: e.currentTarget.scrollTop }) : undefined}
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-ink-soft border-t border-ink-line"
    >
      {header}
      {list.length === 0 ? (empty ?? (
        <div className="text-center py-14 px-6">
          <p className="text-ink-muted text-sm text-balance">{f.q.trim() ? '登録済みのスポットには見つかりません。' : '条件に合うスポットがありません。'}</p>
          {onSearchMap && f.q.trim().length >= MIN_QUERY && (
            <button onClick={onSearchMap} className="mt-4 mx-auto block max-w-full min-h-11 px-5 py-2 rounded-full bg-accent-blue text-white text-sm font-medium break-words">「{f.q.trim()}」を地図で探して登録</button>
          )}
          {(activeCount(f) > 0 || !!f.q) && (
            <button onClick={resetFilters} className="mt-4 h-11 px-5 rounded-full border border-ink-line text-sm font-medium text-accent-blue">検索と絞り込みを解除</button>
          )}
        </div>
      )) : (
        <ul>
          {list.slice(0, limit).map((s) => (
            <Row key={s.id} s={s} dist={base ? fmtDist(distSq(base, s)) : undefined} current={s.id === selectedId} tokens={tokens} onPick={onPick} />
          ))}
        </ul>
      )}
      {list.length > limit && <div ref={more} className="h-10" />}
    </div>
  )
}
