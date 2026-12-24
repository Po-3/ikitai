import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { GENRES, REGIONS } from '../types'
import { PREF_NAMES } from '../lib/prefNames'
import { locate, useSpots } from '../lib/store'
import { setFilters, useFilters, type Sort } from '../lib/filters'
import { showToast } from '../lib/toast'

const chip = (on: boolean) =>
  `shrink-0 h-9 rounded-full border px-3 text-sm outline-none ${on ? 'bg-accent-blue text-white border-transparent' : 'bg-ink-soft text-ink-text border-ink-line'}`

/** 検索欄と絞り込み。地図とリストで同じものを使い、条件も共有する */
export default function FilterBar({ showSort, placeholder = '名前・メモで検索', onSearchFocus, children }: {
  showSort?: boolean
  placeholder?: string
  /** 検索窓に入った・文字を打った（地図では、ここで候補の一覧を開く） */
  onSearchFocus?: () => void
  /** 検索窓のすぐ下に出すもの（候補の一覧）。出している間は、絞り込みのボタンを隠す */
  children?: ReactNode
}) {
  const f = useFilters()
  const spots = useSpots()
  // 都道府県の選択肢は、実際にスポットがある県だけ（地方を選んでいればその中だけ）
  // 件数も出す（都道府県ごとに、いくつあるかが分かるように）
  const prefs = useMemo(() => {
    const n = new Map<string, number>()
    for (const s of spots) if (s.pref && s.pref !== '00' && (!f.region || s.region === f.region)) n.set(s.pref, (n.get(s.pref) ?? 0) + 1)
    return [...n].sort((a, b) => a[0].localeCompare(b[0]))
  }, [spots, f.region])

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

  const onSort = async (v: Sort) => {
    if (v === 'near' && !(await locate())) { showToast('現在地を取得できませんでした。端末の設定で位置情報を許可してください', 'error'); return }
    setFilters({ sort: v })
  }

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 h-11 rounded-full bg-ink-soft border border-ink-line px-4 shadow-sm focus-within:border-accent-blue focus-within:ring-2 focus-within:ring-accent-blue/30">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-ink-muted shrink-0" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" />
        </svg>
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
          <button onClick={() => setFilters({ q: '' })} aria-label="検索語を消す" className="shrink-0 w-7 h-7 -mr-2 grid place-items-center rounded-full text-ink-muted">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
      </label>
      {children}
      <div className={`flex gap-2 overflow-x-auto no-scrollbar -mx-3 px-3 pb-0.5 lg:flex-wrap lg:overflow-visible ${children ? 'hidden' : ''}`}>
        <select aria-label="地方" value={f.region} onChange={(e) => setFilters({ region: e.target.value, pref: '' })} className={chip(!!f.region)}>
          <option value="">地方</option>
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        {prefs.length > 0 && (
          <select aria-label="都道府県" value={f.pref} onChange={(e) => setFilters({ pref: e.target.value })} className={chip(!!f.pref)}>
            <option value="">都道府県</option>
            {prefs.map(([p, n]) => <option key={p} value={p}>{PREF_NAMES[p] ?? p}（{n.toLocaleString()}）</option>)}
          </select>
        )}
        <select aria-label="ジャンル" value={f.genre} onChange={(e) => setFilters({ genre: e.target.value })} className={chip(!!f.genre)}>
          <option value="">ジャンル</option>
          {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
          <option value="未分類">未分類</option>
        </select>
        {showSort && (
          <select aria-label="並び順" value={f.sort} onChange={(e) => void onSort(e.target.value as Sort)} className={chip(false)}>
            <option value="new">新しい順</option>
            <option value="near">近い順</option>
            <option value="name">名前順</option>
          </select>
        )}
      </div>
    </div>
  )
}
