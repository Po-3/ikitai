import { useState } from 'react'
import type { Spot } from '../types'
import { useBackClose } from '../lib/useBackClose'
import { useBottomSheetDrag } from '../lib/useBottomSheetDrag'
import SpotList from './SpotList'

/**
 * スマホ用: いま地図に見えている範囲のスポットの一覧。地図の中心から近い順。
 * 地図は見えたままで、動かすと一覧も付いてくる。1件選ぶと詳細になり、閉じるとこの一覧へ戻る（hidden の間は隠して残す）
 */
export default function AreaSheet({ list, total, center, hidden, onPick, onFitAll, onClose }: {
  list: Spot[]
  /** 絞り込みに合う全部の数（範囲の外も含む） */
  total: number
  center: { lat: number; lng: number } | null
  hidden: boolean
  onPick: (id: string) => void
  onFitAll: () => void
  onClose: () => void
}) {
  const [tall, setTall] = useState(false)
  const drag = useBottomSheetDrag((far) => { if (tall && !far) setTall(false); else onClose() }, () => setTall((v) => !v))
  useBackClose(onClose)
  return (
    <section
      data-sheet
      ref={drag.sheetRef}
      aria-label="この範囲のスポット"
      className={`absolute left-0 right-0 bottom-0 z-20 ${tall ? 'h-[88%]' : 'h-[50%]'} ${hidden ? 'invisible' : ''} flex flex-col bg-ink-soft rounded-t-3xl overflow-hidden shadow-[0_-4px_20px_rgba(0,0,0,0.15)] mx-auto max-w-lg short:h-[92%] short:mx-0 short:left-3 short:right-auto short:w-[20rem]`}
      style={{ transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out, height 200ms ease-out' }}
    >
      <div className="shrink-0 touch-none cursor-grab active:cursor-grabbing pt-3 pb-1" {...drag.handleProps}>
        <div className="w-10 h-1 bg-ink-line rounded-full mx-auto" />
      </div>
      <div className="shrink-0 pl-5 pr-4 pb-2 flex items-center gap-3">
        <h2 className="min-w-0 flex-1 font-semibold whitespace-nowrap" aria-live="polite">この範囲に {list.length.toLocaleString()}件</h2>
        {total > list.length && (
          <button onClick={onFitAll} className="hit shrink-0 h-9 px-2 rounded-full text-sm font-medium text-accent-blue active:bg-ink-card">全{total.toLocaleString()}件<span className="xl-hide">を表示</span></button>
        )}
        <button onClick={onClose} aria-label="閉じる" className="hit shrink-0 w-9 h-9 grid place-items-center rounded-full bg-ink-card text-ink-muted">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <SpotList
        list={list}
        from={center}
        resetKey={center}
        onPick={onPick}
        empty={<p className="text-center text-ink-muted text-sm py-10 px-6">この範囲にはありません。地図を動かすか、縮小してみてください。</p>}
      />
    </section>
  )
}
