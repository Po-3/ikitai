import { useEffect, useRef, useState, type ReactNode } from 'react'
import { distSq, fmtDist } from '../lib/geo'
import { fmtDate } from '../lib/memoParse'
import { PREF_NAMES } from '../lib/prefNames'
import { useMe } from '../lib/store'
import type { Spot } from '../types'

const PAGE = 80

function Row({ s, dist, current, onPick }: { s: Spot; dist?: string; current: boolean; onPick: (id: string) => void }) {
  const place = s.pref && s.pref !== '00' ? PREF_NAMES[s.pref] : s.region
  const when = s.addedAt ? `${fmtDate(s.addedAt)} 登録` : ''
  return (
    <li>
      <button
        onClick={() => onPick(s.id)}
        aria-current={current || undefined}
        className={`w-full text-left px-4 py-3 border-b border-ink-line active:bg-ink-card hover:bg-ink-card ${current ? 'bg-ink-card' : ''}`}
      >
        <div className="font-semibold leading-snug break-words">{s.name}</div>
        <div className="text-xs text-ink-muted mt-0.5">{[place, dist, when].filter(Boolean).join(' ・ ')}</div>
        {s.memo && <div className="text-sm text-ink-muted mt-1 line-clamp-2 break-words">{s.memo}</div>}
      </button>
    </li>
  )
}

/**
 * スポットの一覧。スマホの「リスト」と、パソコンの地図の横の一覧で同じものを使う。
 * 数千件を一度に並べると重いので、下まで来たら続きを出す。
 */
export default function SpotList({ list, onPick, selectedId, header, resetKey }: {
  list: Spot[]
  onPick: (id: string) => void
  selectedId?: string | null
  /** 一覧の先頭に出すもの（パソコンでは、未登録の場所の候補） */
  header?: ReactNode
  /** これが変わったら、先頭から出し直す（絞り込みの条件） */
  resetKey?: unknown
}) {
  const me = useMe()
  const [limit, setLimit] = useState(PAGE)
  const more = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => { setLimit(PAGE); scroller.current?.scrollTo({ top: 0 }) }, [resetKey])

  useEffect(() => {
    const el = more.current
    if (!el) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setLimit((n) => n + PAGE) }, { root: scroller.current, rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [list.length > limit]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto bg-ink-soft border-t border-ink-line">
      {header}
      {list.length === 0 ? (
        <p className="text-center text-ink-muted text-sm py-16 px-6">条件に合うスポットがありません。</p>
      ) : (
        <ul>
          {list.slice(0, limit).map((s) => (
            <Row key={s.id} s={s} dist={me ? fmtDist(distSq(me, s)) : undefined} current={s.id === selectedId} onPick={onPick} />
          ))}
        </ul>
      )}
      {list.length > limit && <div ref={more} className="h-10" />}
    </div>
  )
}
