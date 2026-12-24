import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { GENRES, REGIONS } from '../types'
import { PREF_NAMES } from '../lib/prefNames'
import { locate, useSpots } from '../lib/store'
import { activeCount, clearFacets, setFilters, useFilters, type Sort } from '../lib/filters'
import { genreOf } from '../lib/genre'
import { showToast } from '../lib/toast'

/**
 * 絞り込みのボタン。見た目は自前で描き、上に透明な選択欄を重ねる（押すと、端末の選択の画面が出る）。
 * 選択欄をそのまま見せると、いちばん長い選択肢の幅まで広がって、右のボタンが画面の外へ押し出されるため
 */
function ChipSelect({ label, text, on, value, onChange, children, quiet }: {
  label: string; text: string; on: boolean; value: string; onChange: (v: string) => void; children: ReactNode
  /** 枠を付けない（並び順） */
  quiet?: boolean
}) {
  return (
    <label className={`relative shrink-0 h-10 rounded-full pl-3.5 pr-2.5 text-sm flex items-center gap-0.5 focus-within:ring-2 focus-within:ring-accent-blue/60 ${
      quiet ? 'text-accent-blue font-medium' : on ? 'bg-accent-blue text-white font-medium shadow-sm' : 'bg-ink-soft border border-ink-line shadow-sm hover:bg-ink-card'}`}
    >
      <span className="whitespace-nowrap" aria-hidden="true">{text}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="opacity-70" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute -inset-y-0.5 inset-x-0 w-full h-11 opacity-0 cursor-pointer text-base text-ink-text bg-ink-soft">{children}</select>
    </label>
  )
}

const SORTS: Record<Sort, string> = { new: '新しい順', near: '近い順', name: '名前順' }

/** 並び順の切り替え */
export function SortChip() {
  const f = useFilters()
  const onSort = async (v: Sort) => {
    if (v === 'near' && !(await locate())) { showToast('現在地を取得できませんでした。端末の設定で位置情報を許可してください', 'error'); return }
    setFilters({ sort: v })
  }
  return (
    <ChipSelect quiet label="並び順" text={SORTS[f.sort]} on={false} value={f.sort} onChange={(v) => void onSort(v as Sort)}>
      {(Object.keys(SORTS) as Sort[]).map((k) => <option key={k} value={k}>{SORTS[k]}</option>)}
    </ChipSelect>
  )
}

/** 検索欄と絞り込み。地図とリストで同じものを使い、条件も共有する */
export default function FilterBar({ placeholder = '名前・メモで検索', onSearchFocus, onSearchClose, children }: {
  placeholder?: string
  /** 検索窓に入った・文字を打った（地図では、ここで候補の一覧を開く） */
  onSearchFocus?: () => void
  /** 検索をやめて閉じる。渡しているあいだ、虫めがねの代わりに「‹」を出す（入れた言葉は消さない） */
  onSearchClose?: () => void
  /** 検索窓のすぐ下に出すもの（候補の一覧）。出している間は、絞り込みのボタンを隠す */
  children?: ReactNode
}) {
  const f = useFilters()
  const spots = useSpots()
  // 選択肢には件数も出す（どこに・何が、いくつあるかが分かるように）。0件のものは出さない。
  // 都道府県は選んでいる地方の中、ジャンルは選んでいる地方・都道府県の中で数える
  const { regions, prefs, genres } = useMemo(() => {
    const regions = new Map<string, number>(), prefs = new Map<string, number>(), genres = new Map<string, number>()
    const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
    for (const s of spots) {
      add(regions, s.region)
      if (f.region && s.region !== f.region) continue
      if (s.pref && s.pref !== '00') add(prefs, s.pref)
      if (f.pref && s.pref !== f.pref) continue
      add(genres, genreOf(s) ?? '未分類')
    }
    const inOrder = (m: Map<string, number>, order: readonly string[], cur: string) =>
      [...order, ...[...m.keys()].filter((k) => !order.includes(k))].filter((k) => m.has(k) || k === cur).map((k) => [k, m.get(k) ?? 0] as const)
    return {
      regions: inOrder(regions, REGIONS, f.region),
      prefs: inOrder(prefs, Object.keys(PREF_NAMES).sort(), f.pref),
      genres: inOrder(genres, [...GENRES, '未分類'], f.genre),
    }
  }, [spots, f.region, f.pref, f.genre])
  const n = (c: number) => `（${c.toLocaleString()}）`

  // キーボードの「/」で検索窓へ（パソコン向け。文字を打っている最中や、重ねた画面が出ている間は何もしない）
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
      const t = e.target as HTMLElement | null
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return
      if (document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className={children ? 'space-y-2' : 'space-y-2 short:space-y-0 short:flex short:items-center short:gap-2'}>
      <label className="short:flex-1 short:min-w-0 flex items-center gap-2 h-11 rounded-full bg-ink-soft border border-ink-line px-4 shadow-sm focus-within:border-accent-blue focus-within:ring-2 focus-within:ring-accent-blue/30">
        {onSearchClose ? (
          // 押せる広さを取りつつ、右の文字の位置は虫めがねのときと変えない
          <button type="button" onClick={onSearchClose} aria-label="検索を閉じる" className="shrink-0 w-11 h-11 -ml-4 -mr-2.5 grid place-items-center rounded-full text-ink-text">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
          </button>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-ink-muted shrink-0" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" />
          </svg>
        )}
        <input
          ref={input}
          type="search"
          value={f.q}
          onChange={(e) => { setFilters({ q: e.target.value }); onSearchFocus?.() }}
          onFocus={onSearchFocus}
          // 検索キーを押したら、候補が見えるように文字入力の画面をしまう
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="search"
          // 入力中の目印は、外側の丸い枠の色で出す（四角い枠を中に重ねない）
          className="flex-1 min-w-0 bg-transparent focus-visible:outline-none text-base placeholder:text-ink-muted"
        />
        {f.q && (
          <button onClick={() => setFilters({ q: '' })} aria-label="検索語を消す" className="shrink-0 w-11 h-11 -mr-4 grid place-items-center rounded-full text-ink-muted">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
      </label>
      {children}
      <div className={`flex gap-1.5 overflow-x-auto no-scrollbar -mx-3 px-3 py-0.5 short:mx-0 short:px-0 short:shrink-0 ${children ? 'hidden' : ''}`}>
        {activeCount(f) > 0 && (
          <button onClick={clearFacets} aria-label="絞り込みを解除" title="絞り込みを解除" className="shrink-0 w-10 h-10 rounded-full bg-ink-soft border border-ink-line shadow-sm grid place-items-center text-ink-muted hover:bg-ink-card">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
        <ChipSelect label="地方" text={f.region || '地方'} on={!!f.region} value={f.region} onChange={(v) => setFilters({ region: v, pref: '' })}>
          <option value="">すべての地方</option>
          {regions.map(([r, c]) => <option key={r} value={r}>{r}{n(c)}</option>)}
        </ChipSelect>
        {prefs.length > 0 && (
          <ChipSelect label="都道府県" text={f.pref ? PREF_NAMES[f.pref] ?? f.pref : '都道府県'} on={!!f.pref} value={f.pref} onChange={(v) => setFilters({ pref: v })}>
            <option value="">すべての都道府県</option>
            {prefs.map(([p, c]) => <option key={p} value={p}>{PREF_NAMES[p] ?? p}{n(c)}</option>)}
          </ChipSelect>
        )}
        <ChipSelect label="ジャンル" text={f.genre || 'ジャンル'} on={!!f.genre} value={f.genre} onChange={(v) => setFilters({ genre: v })}>
          <option value="">すべてのジャンル</option>
          {genres.map(([g, c]) => <option key={g} value={g}>{g}{n(c)}</option>)}
        </ChipSelect>
      </div>
    </div>
  )
}
