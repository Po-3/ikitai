import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Spot } from '../types'
import { distSq, fmtDist, fmtKm } from '../lib/geo'
import { hasGoogleKey } from '../lib/google'
import type { Bounds } from '../lib/mapEngine'
import { dropRegistered, findDuplicate, MIN_QUERY, placeDetails, searchErrorMessage, suggestPlaces, type PlaceHit, type PlaceSuggestion } from '../lib/placeSearch'
import { PREF_NAMES } from '../lib/prefNames'
import { getSpots } from '../lib/store'
import { showToast } from '../lib/toast'
import { genreOf } from '../lib/genre'
import { memoPreview } from '../lib/memoParse'
import { hasMouse } from '../lib/useWide'
import GenreIcon from './GenreIcon'
import Spinner from './Spinner'

interface Props {
  /** 検索窓に打った言葉 */
  q: string
  /** 言葉に合う登録済みのスポット（並べ替え済み）。言葉が空のときは、絞り込みに合う全部 */
  matches: Spot[]
  /** 「近い順」の基準の場所。isMe は現在地、そうでなければ地図の中心 */
  origin: { lat: number; lng: number; isMe: boolean } | null
  /** いま地図に見えている範囲。その近くの場所を優先する（引いた縮尺のときは null で全国から） */
  getBias(): Bounds | null
  /** 登録済みのスポットを選んだ */
  onOpenSpot(id: string): void
  /** まだ登録していない場所を選んだ */
  onPickPlace(hit: PlaceHit): void
  /** パソコン用: 検索窓の下に重ねず、一覧の先頭に未登録の場所だけを並べる（登録済みは、下の一覧にそのまま出ている） */
  inline?: boolean
}

// 地図から直接登録する操作の呼び方。マウスなら右クリック、指なら長押し
const PRESS = hasMouse ? '右クリック' : '長押し'

// 登録済みは3件まで。その下のGoogleの候補が、文字入力の画面（キーボード）に隠れないようにする
const SHOW_MATCHES = 3
// 言葉が空のときに出す、付近のスポットの数
const SHOW_NEAR = 30
// 打ち終わりを待つ時間。Googleへの問い合わせは1回ごとに数えられるので、1文字ごとには呼ばない
const WAIT_MS = 450

const rowClass = 'w-full text-left px-4 py-2.5 flex items-center gap-3 active:bg-ink-card hover:bg-ink-card'
const head = 'px-4 pt-3 pb-1 text-xs font-medium text-ink-muted'
const msg = 'px-4 py-2 text-sm text-ink-muted'
// 行の右端の印。登録済みか未登録かを、色と文字の両方で見分けられるようにする
const badge = 'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium'

/** 検索窓の下に出す候補の一覧。登録済みのスポットと、Googleマップの場所の両方を出す */
export default function SearchSuggest({ q, matches, origin, getBias, onOpenSpot, onPickPlace, inline }: Props) {
  const [places, setPlaces] = useState<PlaceSuggestion[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [picking, setPicking] = useState('')
  const query = q.trim()
  const navigate = useNavigate()

  // 言葉が空のあいだは、付近のスポットを近い順に出す
  const near = useMemo(() => {
    if (query || !origin) return []
    return matches.map((s) => ({ s, d: distSq(origin, s) })).sort((a, b) => a.d - b.d).slice(0, SHOW_NEAR)
  }, [query, matches, origin])

  // 言葉に合う登録済みのスポット。基準の場所が分かるときは、近いものから選んで距離も出す
  const shownMatches = useMemo(() => {
    if (!query) return []
    if (!origin) return matches.slice(0, SHOW_MATCHES).map((s) => ({ s, d: undefined as number | undefined }))
    return matches.map((s) => ({ s, d: distSq(origin, s) as number | undefined })).sort((a, b) => a.d! - b.d!).slice(0, SHOW_MATCHES)
  }, [query, matches, origin])

  // 一覧の高さを、文字入力の画面（キーボード）に隠れない範囲に収める。
  // iPhoneでは vh がキーボードの分だけ縮まないので、実際に見えている高さから決める
  const list = useRef<HTMLDivElement>(null)
  const [maxH, setMaxH] = useState<number>()
  useEffect(() => {
    const vv = window.visualViewport
    const fit = () => {
      const el = list.current
      if (!el) return
      const room = (vv?.height ?? window.innerHeight) - el.getBoundingClientRect().top - 64
      setMaxH(Math.max(140, Math.min(room, window.innerHeight * 0.62)))
    }
    fit()
    vv?.addEventListener('resize', fit)
    window.addEventListener('resize', fit)
    return () => { vv?.removeEventListener('resize', fit); window.removeEventListener('resize', fit) }
  }, [])
  // もう登録してある場所なので、候補から外した数
  const [hidden, setHidden] = useState(0)

  useEffect(() => {
    setError('')
    if (!hasGoogleKey || query.length < MIN_QUERY) { setPlaces([]); setHidden(0); setLoading(false); return }
    let dead = false
    setLoading(true)
    const timer = window.setTimeout(() => {
      suggestPlaces(query, getBias(), origin)
        // 同じ店は1件だけ出す: もう登録してある場所は「登録済み」の側にだけ出し、候補からは外す
        .then((list) => dropRegistered(list, getSpots()))
        .then((r) => { if (!dead) { setPlaces(r.list); setHidden(r.hidden) } })
        .catch((e) => { if (!dead) { setPlaces([]); setHidden(0); setError(searchErrorMessage(e)) } })
        .finally(() => { if (!dead) setLoading(false) })
    }, WAIT_MS)
    return () => { dead = true; window.clearTimeout(timer) }
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (s: PlaceSuggestion) => {
    if (picking) return
    setPicking(s.id)
    try {
      const hit = await placeDetails(s)
      // 同じ名前・同じ場所のものが登録済みなら、二重に登録せず、登録済みのほうを開く。
      // 名前が違う・場所が違うものは登録画面へ進む（近くに似た名前があれば、登録画面で知らせる）
      const already = findDuplicate(hit, getSpots())
      if (already) { showToast('登録済みのスポットです。登録済みのほうを開きました', 'success'); onOpenSpot(already.id) }
      else onPickPlace(hit)
    } catch (e) {
      showToast(searchErrorMessage(e), 'error')
    } finally {
      setPicking('')
    }
  }

  // 行の補足。距離が分かるときは先頭に出す
  const spotSub = (s: Spot, d?: number) =>
    [d != null ? fmtDist(d) : '', s.pref && s.pref !== '00' ? PREF_NAMES[s.pref] : s.region, memoPreview(s.memo, s.addedAt)].filter(Boolean).join(' ・ ')

  // 登録済みのスポットの行。左は地図の点と同じジャンルの印、右に「登録済」
  const spotRow = (s: Spot, d?: number) => (
    <button key={s.id} className={rowClass} onClick={() => onOpenSpot(s.id)}>
      <GenreIcon genre={genreOf(s)} className="w-8 h-8" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-snug truncate">{s.name}</span>
        <span className="block text-xs text-ink-muted truncate">{spotSub(s, d)}</span>
      </span>
      <span className={`${badge} bg-accent-green/15 text-accent-greenText`}>登録済</span>
    </button>
  )

  // 未登録の場所（Googleの候補）の行。左は白抜きのピン、右に「未登録」
  const placeRow = (p: PlaceSuggestion) => (
    <button key={p.id} className={rowClass} onClick={() => void pick(p)} disabled={!!picking}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-ink-muted mx-[7px]" aria-hidden="true">
        <path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" />
      </svg>
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-snug truncate">{p.name}</span>
        <span className="block text-xs text-ink-muted truncate">{[p.meters != null ? fmtKm(p.meters / 1000) : '', p.sub].filter(Boolean).join(' ・ ')}</span>
      </span>
      {picking === p.id ? <Spinner className="w-4 h-4 shrink-0" />
        : <span className={`${badge} border border-accent-blue text-accent-blue`}>未登録</span>}
    </button>
  )
  // 登録済みと未登録を1本にまとめ、近い順に並べる（距離が分からないものは後ろ）
  const rows = [
    ...shownMatches.map(({ s, d }) => ({ km: d != null ? Math.sqrt(d) * 111.32 : Infinity, el: spotRow(s, d) })),
    ...places.map((p) => ({ km: p.meters != null ? p.meters / 1000 : Infinity, el: placeRow(p) })),
  ].sort((a, b) => a.km - b.km)

  if (inline) {
    if (!hasGoogleKey || query.length < MIN_QUERY) return null
    return (
      <div className="border-b-4 border-ink" aria-live="polite">
        <p className={head}>未登録の場所（Googleマップ）</p>
        {places.map(placeRow)}
        {error && <p className={`${msg} !text-accent-red`}>{error}</p>}
        {!error && loading && places.length === 0 && <p className={`${msg} flex items-center gap-2`}><Spinner className="w-4 h-4" />探しています…</p>}
        {!error && !loading && places.length === 0 && (
          <p className={msg}>{matches.length > 0 || hidden > 0 ? '登録済みのもの以外は、見つかりませんでした。' : '見つかりませんでした。地名を足してみてください。'}</p>
        )}
        <p className="px-4 pt-1 pb-2.5 text-xs text-ink-muted">選ぶと、地図で場所を確かめてから登録できます。地図の{PRESS}でも、「{query}」の名前で登録できます。</p>
      </div>
    )
  }

  if (!query) {
    if (!origin) return null
    return (
      <div className="mt-2 rounded-2xl bg-ink-soft border border-ink-line shadow-lg overflow-hidden">
        <div ref={list} className="overflow-y-auto pb-2" style={{ maxHeight: maxH ?? '46vh' }}>
          <p className={head}>{origin.isMe ? '現在地から近い順' : '地図の中心から近い順'}</p>
          {near.length === 0 && <p className="px-4 pb-1 text-sm text-ink-muted">条件に合うスポットがありません。</p>}
          {near.map(({ s, d }) => spotRow(s, d))}
        </div>
        <p className="px-4 py-2 text-xs text-ink-muted border-t border-ink-line">言葉を入れると、未登録の場所も探して登録できます。</p>
      </div>
    )
  }

  return (
    <div className="mt-2 rounded-2xl bg-ink-soft border border-ink-line shadow-lg overflow-hidden" aria-live="polite">
      <div ref={list} className="overflow-y-auto py-1" style={{ maxHeight: maxH ?? '46vh' }}>
        {rows.map((r) => r.el)}
        {matches.length > SHOW_MATCHES && (
          <button onClick={() => navigate('/list')} className="w-full text-left px-4 min-h-11 text-sm font-medium text-accent-blue active:bg-ink-card hover:bg-ink-card">登録済みの {matches.length.toLocaleString()}件をすべてリストで見る ›</button>
        )}

        {hasGoogleKey && query.length < MIN_QUERY && <p className={msg}>{MIN_QUERY}文字以上で、未登録の場所も探します。</p>}
        {error && <p className={`${msg} !text-accent-red`}>{error}</p>}
        {!error && loading && places.length === 0 && <p className={`${msg} flex items-center gap-2`}><Spinner className="w-4 h-4" />未登録の場所を探しています…</p>}
        {!error && !loading && hasGoogleKey && query.length >= MIN_QUERY && places.length === 0 && (
          <p className={msg}>{matches.length > 0 || hidden > 0 ? '未登録の場所は、ほかに見つかりませんでした。' : '見つかりませんでした。地名を足してみてください。'}</p>
        )}
      </div>
      <p className="px-4 py-2 text-xs text-ink-muted border-t border-ink-line">「未登録」を選ぶと、場所を確かめてから登録できます。地図の{PRESS}でも、「{query}」の名前で登録できます。</p>
    </div>
  )
}
