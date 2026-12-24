import { useEffect, useMemo, useRef, useState } from 'react'
import AddSpotCard from '../components/AddSpotCard'
import AddSpotSheet, { newDraft, type AddDraft, type AddTarget } from '../components/AddSpotSheet'
import AreaSheet from '../components/AreaSheet'
import FilterBar, { SortChip } from '../components/FilterBar'
import PlacingBar from '../components/PlacingBar'
import SearchSuggest from '../components/SearchSuggest'
import SpotList from '../components/SpotList'
import { SpotDock, SpotPanel } from '../components/SpotSheet'
import Spinner from '../components/Spinner'
import { hasUnsaved, leave, replaceDraft, useDraftKept } from '../lib/discard'
import { activeCount, applyFilters, getFilters, resetFilters, setFilters, useFiltered, useFilters } from '../lib/filters'
import { distSq } from '../lib/geo'
import { genreOf } from '../lib/genre'
import { createMap, type Bounds, type LngLat, type MapEngine } from '../lib/mapEngine'
import { getMe, locate, locateIfAllowed, meAge, useMe, useSpots } from '../lib/store'
import { useIsDark } from '../lib/theme'
import type { Spot } from '../types'
import { showToast } from '../lib/toast'
import { hasGoogleKey, quotaResetAt } from '../lib/google'
import { getSelected, select, showOnMap, takeSearchAsk, useFlyTick, useSelected } from '../lib/ui'
import { hasMouse, useIsWide } from '../lib/useWide'

// 前回見ていた位置。縮尺はGoogleマップの数え方
const VIEW_KEY = 'ik-gmap-view'
// パソコンの一覧を「地図の範囲」だけにするか
const AREA_KEY = 'ik-area-list'
// 現在地から始めるときの縮尺（まわり数kmが入る）
const ME_ZOOM = 13
// ほかのアプリからこれだけ時間をあけて戻ったら、開き直したのと同じに扱って現在地へ戻す
const AWAY_MS = 30 * 60 * 1000
// 取ってからこれより時間がたった現在地は、アプリに戻ったときに取り直す
const ME_FRESH_MS = 60 * 1000
// 最初は日本全体が入る縮尺
const JAPAN: { center: LngLat; zoom: number } = { center: [137.2, 37.6], zoom: 5 }

function savedView(): { center: LngLat; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as { center: LngLat; zoom: number } | null
    if (v && Number.isFinite(v.center?.[0]) && Number.isFinite(v.center?.[1]) && Number.isFinite(v.zoom)) return v
  } catch { /* 壊れていたら初期位置から */ }
  return JAPAN
}

/** 登録しようとしている場所と、書いた内容。first は書く前の内容（書きかけがあるかを見分ける）。
 *  open が false のあいだは小さいカードだけを出し、地図を自由に見られるようにする */
interface Adding { at: AddTarget; first: AddDraft; draft: AddDraft; open: boolean }
const startAdding = (at: AddTarget, open: boolean): Adding => { const first = newDraft(at); return { at, first, draft: first, open } }

// 登録の途中の控え。店を調べに別のアプリへ行っている間に、端末がアプリを読み込み直しても、続きから登録できるように残す
const ADDING_KEY = 'ik-adding'
const ADDING_KEEP_MS = 24 * 60 * 60 * 1000
function savedAdding(): Adding | null {
  try {
    const v = JSON.parse(localStorage.getItem(ADDING_KEY) ?? 'null') as (Adding & { savedAt: number }) | null
    if (!v || !(Date.now() - v.savedAt < ADDING_KEEP_MS) || !Number.isFinite(v.at?.lat) || !Number.isFinite(v.at?.lng)) return null
    if (typeof v.first?.memo !== 'string' || typeof v.draft?.name !== 'string' || typeof v.draft.memo !== 'string') return null
    return { at: v.at, first: v.first, draft: v.draft, open: false }
  } catch { return null }
}

const blurSearch = () => { const el = document.activeElement; if (el instanceof HTMLInputElement && el.type === 'search') el.blur() }

/** 地図。アプリを開いている間は作り直さず、ほかのタブにいる間は隠しておく（active=false） */
export default function MapView({ active }: { active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const engine = useRef<MapEngine | null>(null)
  // 地図の準備ができたか。0 はまだ、それ以外は何回目に作った地図か。
  // 真偽で持つと、作り直しがすぐ終わったときに「変わっていない」とみなされ、新しい地図へ点を入れ直す処理が動かない
  const [ready, setReady] = useState(0)
  const built = useRef(0)
  const [adding, setAdding] = useState<Adding | null>(savedAdding)
  useEffect(() => {
    try {
      if (adding) localStorage.setItem(ADDING_KEY, JSON.stringify({ ...adding, savedAt: Date.now() }))
      else localStorage.removeItem(ADDING_KEY)
    } catch { /* 控えが残らないだけ */ }
  }, [adding])
  const written = !!adding && (Object.keys(adding.first) as (keyof AddDraft)[]).some((k) => adding.draft[k] !== adding.first[k])
  useDraftKept(written)
  // ＋ボタンで、登録する場所を地図の中央のピンに合わせているところか
  const [placing, setPlacing] = useState(false)
  // スマホの「この範囲」の一覧を開いているか
  const [areaOpen, setAreaOpen] = useState(false)
  // パソコンの一覧を、地図に見えている範囲だけにするか（選んだほうを覚えておく）
  const [areaOnly, setAreaOnlyState] = useState(() => { try { return localStorage.getItem(AREA_KEY) === '1' } catch { return false } })
  const setAreaOnly = (on: boolean) => { setAreaOnlyState(on); try { localStorage.setItem(AREA_KEY, on ? '1' : '0') } catch { /* 保存できなくても、この起動中は効く */ } }
  // いま地図に見えている範囲（地図が止まるたびに更新する）
  const [view, setView] = useState<{ bounds: Bounds; center: { lat: number; lng: number } } | null>(null)
  // 検索窓の下の候補の一覧を出しているか
  const [suggesting, setSuggesting] = useState(false)
  // 検索を終える。検索窓から入力の印も外す（残ったままだと、文字入力の画面がカードに重なったり、
  // あとで重ねた画面を閉じたときに検索窓へ戻って、検索がひとりでに始まったりする）
  const endSearch = () => { setSuggesting(false); blurSearch() }
  const suggestingRef = useRef(false)
  suggestingRef.current = suggesting
  const [locating, setLocating] = useState(false)
  // 検索窓をタップしたときに「近い順」を出す基準の場所
  const [origin, setOrigin] = useState<{ lat: number; lng: number; isMe: boolean } | null>(null)
  // 地図に触ったか。現在地が分かるのが遅れたとき、動かしたあとの地図を勝手に戻さないため
  const touched = useRef(false)
  // 地図を出せない理由。'key' はキーが無い・使えない、'load' は通信などで読み込めない
  const [failed, setFailed] = useState<'' | 'key' | 'load'>(hasGoogleKey ? '' : 'key')
  const [attempt, setAttempt] = useState(0)
  // 「もう一度読み込む」を押した直後か。すぐに失敗すると、押しても何も起きないように見えるので、読み込み中を少しのあいだ見せる
  const [retrying, setRetrying] = useState(false)
  const retryMap = () => {
    setRetrying(true)
    window.setTimeout(() => { setRetrying(false); setAttempt((n) => n + 1) }, 700)
  }
  // Googleマップの1日の上限に達して地図が暗いとき、それが戻る時刻（ふだんは0）。暗くても地図は使えるので、隠さない
  const [resetAt, setResetAt] = useState(0)
  const [quotaNote, setQuotaNote] = useState(true)
  const spots = useSpots()
  const shown = useFiltered()
  const filters = useFilters()
  const q = filters.q
  // 広い画面（パソコン）では、一覧・詳細・登録を地図の左に並べる。地図の上には何も重ねない
  const wide = useIsWide()
  const wideRef = useRef(wide)
  wideRef.current = wide
  // 下から出るシートに隠れないよう、目的の場所を上へ寄せる量。パソコンではシートを重ねないので寄せない
  const lift = (ratio: number) => (wideRef.current ? 0 : -Math.round((box.current?.clientHeight ?? 600) * ratio))
  // スマホ: 上の検索欄と、下のシートやカードのあいだの、見えている所の真ん中へ寄せる量。シートの高さは開いてから測る
  const header = useRef<HTMLDivElement>(null)
  const liftToGap = () => {
    const map = box.current
    if (wideRef.current || !map) return 0
    const m = map.getBoundingClientRect()
    const sheets = [...(map.parentElement?.querySelectorAll<HTMLElement>('[data-sheet]') ?? [])].filter((x) => getComputedStyle(x).visibility !== 'hidden')
    // 横向きでは、シートは左に寄せてあり、地図の真ん中を隠さない
    const side = m.height <= 420
    const bottom = side || !sheets.length ? m.height : Math.min(...sheets.map((x) => x.getBoundingClientRect().top)) - m.top
    const top = (header.current?.getBoundingClientRect().bottom ?? m.top) - m.top
    // ピンは先端から上へ約60px、その上に名前の吹き出しが約35px出る
    const tip = Math.min(bottom - 12, Math.max(top + 100, (top + 100 + bottom) / 2))
    return Math.round(tip - m.height / 2)
  }
  const selectedId = useSelected()
  const flyTick = useFlyTick()
  const me = useMe()
  const selected = useMemo(() => spots.find((s) => s.id === selectedId) ?? null, [spots, selectedId])

  const refreshView = () => {
    const e = engine.current, bounds = e?.getBounds()
    if (!e || !bounds) return
    const [lng, lat] = e.getView().center
    setView({ bounds, center: { lat, lng } })
  }
  // 範囲の一覧から1件開くと、地図がそこへ動く。それで一覧の中身や順番まで変わると、閉じて次を見るときに見失うので、
  // 自分で地図を動かすまでは、開く前の一覧のままにする
  const movedByHand = useRef(false)
  const holdList = useRef(false)
  holdList.current = areaOpen || (wide && areaOnly)
  // 見えている範囲のスポット。地図の中心から近い順
  const inView = useMemo(() => {
    if (!view) return []
    const { bounds: b, center } = view
    return shown.filter((s) => s.lat >= b.south && s.lat <= b.north && s.lng >= b.west && s.lng <= b.east)
      .map((s) => ({ s, d: distSq(center, s) })).sort((x, y) => x.d - y.d).map((x) => x.s)
  }, [shown, view])
  // 地図の色（明るい・暗い）は作るときにしか決められないので、変わったら同じ位置で作り直す
  const dark = useIsDark()

  useEffect(() => {
    if (!hasGoogleKey) return
    let dead = false
    setFailed('')
    setResetAt(0)
    const again = built.current > 0
    // 現在地がもう分かっていれば、そこから始める（分かるのが後になったら、分かった時点で動かす）
    const at = again || getSelected() ? null : getMe()
    const v = at ? { center: [at.lng, at.lat] as LngLat, zoom: ME_ZOOM } : savedView()
    void createMap({
      container: box.current!,
      center: v.center,
      zoom: v.zoom,
      // 編集の途中なら、別のスポットや何も無いところに触れても、黙って捨てずにたずねる
      // 登録の途中なら、登録はカードに戻しておく。スポットを見終わって閉じると、カードがまた出る
      onSpotClick: (id) => leave(() => { endSearch(); if (!placingRef.current) { collapse(); select(id) } }),
      onBlankClick: () => leave(() => { endSearch(); select(null) }),
      onLongPress: ([lng, lat]) => replaceDraft(() => {
        endSearch()
        setPlacing(false)
        // 開いていたスポットの詳細は閉じる（登録の画面の下に残さない）
        select(null)
        // 検索窓に言葉が入っていれば、名前として入れておく（打ち直さずに済むように）
        setAdding(startAdding({ lat, lng, name: getFilters().q.trim() || undefined }, true))
        // 登録の画面に隠れないよう、押した場所を画面の上のほうへ寄せる（縮尺は変えない）
        // パソコンでは登録の画面が地図に重ならないので、地図は動かさない
        const e = engine.current
        if (!wideRef.current) e?.flyTo([lng, lat], e.getView().zoom, lift(0.3))
      }),
      onError: (kind) => {
        if (dead) return
        if (kind === 'quota') setResetAt(quotaResetAt())
        else setFailed(kind)
      },
      onMoveEnd: () => {
        const e = engine.current
        if (!e) return
        if (!(getSelected() && holdList.current && !movedByHand.current)) refreshView()
        try { localStorage.setItem(VIEW_KEY, JSON.stringify(e.getView())) } catch { /* 保存できなくても動く */ }
      },
    }).then((e) => {
      if (dead) { e.destroy(); return }
      engine.current = e
      setReady(++built.current)
    }).catch(() => { if (!dead) setFailed('load') })
    return () => { dead = true; engine.current?.destroy(); engine.current = null; setReady(0) }
  }, [attempt, dark])

  // 圏外などで地図を読み込めなかったときは、つながったら自動で読み込み直す
  useEffect(() => {
    if (failed !== 'load') return
    const retry = () => setAttempt((n) => n + 1)
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed])

  // 1日の上限に達したときは、戻る時刻を過ぎたら、アプリごと読み込み直す。
  // 上限の判定はGoogleの部品を読み込んだときに決まるようで、地図だけを作り直しても、問い合わせ直さない
  useEffect(() => {
    // 何かを開いて見ている・書いている途中では、読み込み直さない
    if (!resetAt || !active || selected || adding) return
    const check = () => {
      if (document.visibilityState === 'visible' && Date.now() >= resetAt + 5 * 60_000 && !hasUnsaved()) window.location.reload()
    }
    check()
    const timer = window.setInterval(check, 30_000)
    document.addEventListener('visibilitychange', check)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [active, resetAt, !!selected, !!adding]) // eslint-disable-line react-hooks/exhaustive-deps

  // 絞り込みの結果を点にする。選んでいるスポットは、絞り込みから外れていても点を残す
  useEffect(() => {
    if (!ready) return
    // 登録する場所の周辺を確かめているあいだは、検索の言葉では絞らない（探した店の名前で、まわりの登録済みが消えないように）
    const base = adding && filters.q ? applyFilters(spots, { ...filters, q: '' }, null) : shown
    const list = selected && !base.includes(selected) ? [...base, selected] : base
    engine.current?.setDots(list.map((s) => ({ id: s.id, lng: s.lng, lat: s.lat, name: s.name, genre: genreOf(s) })))
  }, [ready, shown, selected, !!adding]) // eslint-disable-line react-hooks/exhaustive-deps

  // 大きいピンは1本。選んでいるスポットが先で、無ければ登録しようとしている場所に立てる（どちらも無ければ消す）
  const showPin = () => {
    const e = engine.current
    if (selected) e?.select([selected.lng, selected.lat], selected.name, genreOf(selected))
    else if (adding) e?.select([adding.at.lng, adding.at.lat], adding.draft.name.trim(), adding.draft.genre || undefined, true)
    else e?.select(null)
  }

  // 選んだスポットにピンを立て、下のシートに隠れない位置へ寄せる
  const lastFly = useRef(0)
  useEffect(() => {
    const e = engine.current
    if (!ready || !e) return
    showPin()
    if (!selected) return
    movedByHand.current = false
    const c: LngLat = [selected.lng, selected.lat]
    const fromList = flyTick !== lastFly.current
    lastFly.current = flyTick
    const offset = liftToGap()
    if (fromList) e.flyTo(c, Math.max(e.getView().zoom, 15), offset)
    else e.flyTo(c, e.getView().zoom, offset)
  }, [ready, selected?.id, flyTick]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ready) engine.current?.setMe(me ? [me.lng, me.lat] : null) }, [ready, me])
  // パソコンでは、拡大・縮小のボタンを出す（スマホは2本指で足りるので出さない）
  useEffect(() => { if (ready) engine.current?.setDesktop(wide) }, [ready, wide])

  // 登録しようとしている場所にも、ピンを立てて見せる（1文字打つごとには描き直さない）
  useEffect(() => { if (ready) showPin() }, [ready, adding?.at, adding?.open]) // eslint-disable-line react-hooks/exhaustive-deps

  // 初めて開いたとき（前回の位置が無いとき）は、登録したスポットが全部入る位置から始める。
  // 画面の幅で入る範囲が変わるので、決め打ちの縮尺にはしない
  const firstFit = useRef(localStorage.getItem(VIEW_KEY) == null)
  useEffect(() => {
    if (!ready || !firstFit.current || !spots.length) return
    firstFit.current = false
    engine.current?.fitTo(spots.map((s) => [s.lng, s.lat] as LngLat), wideRef.current)
  }, [ready, spots])

  // 地方・都道府県を選んだら、そのスポットが入る位置へ地図を動かす（選んだのに、地図には何も見えないことがないように）
  const area = `${filters.region}|${filters.pref}`
  const lastArea = useRef(area)
  useEffect(() => {
    if (!ready || lastArea.current === area) return
    lastArea.current = area
    if (area === '|' || !shown.length) return
    touched.current = true
    engine.current?.fitTo(shown.map((s) => [s.lng, s.lat] as LngLat), wideRef.current)
  }, [ready, area, shown])

  // 絞り込みを選んだら、開いていた詳細は閉じる（選んだ結果が、詳細の後ろに隠れたままにならないように）
  const facets = `${area}|${filters.genre}`
  const lastFacets = useRef(facets)
  useEffect(() => {
    if (lastFacets.current === facets) return
    lastFacets.current = facets
    if (activeCount(filters) > 0 && !hasUnsaved()) select(null)
  }, [facets]) // eslint-disable-line react-hooks/exhaustive-deps

  // ほかのタブへ移ったら、検索の候補は閉じておく。リストから「地図で探す」で来たときは、候補を開く
  useEffect(() => {
    if (!active) setSuggesting(false)
    else if (takeSearchAsk()) startSuggest()
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  // 地図を開いたら、現在地から始める。位置情報が使えないときは、前回見ていた位置のまま。
  // スポットを選んでいる・登録の途中・もう地図を動かした、のどれかなら動かさない
  const goToMe = async () => {
    const p = getMe() ?? await locate()
    const e = engine.current
    if (!p || !e || touched.current || getSelected() || addingRef.current) return
    e.flyTo([p.lng, p.lat], ME_ZOOM)
  }
  const addingRef = useRef(false)
  addingRef.current = !!adding || placing
  const placingRef = useRef(false)
  placingRef.current = placing
  useEffect(() => {
    if (!ready) return
    const el = box.current
    // 検索の候補を出したまま地図を動かし始めたら（ドラッグ・2本指）、検索を閉じて地図を広く見せる。
    // 触れただけでは閉じない（1回押しただけのときは、いままでどおり onBlankClick・onSpotClick で閉じる）
    const fingers = new Map<number, { x: number; y: number }>()
    const closeSearch = () => { if (suggestingRef.current && !wideRef.current) endSearch() }
    const onTouch = (e: PointerEvent | WheelEvent) => {
      touched.current = true
      movedByHand.current = true
      if (e.type === 'wheel') { closeSearch(); return }
      const f = e as PointerEvent
      if (f.isPrimary) fingers.clear()
      fingers.set(f.pointerId, { x: f.clientX, y: f.clientY })
      if (fingers.size > 1) closeSearch()
    }
    const onDrag = (e: PointerEvent) => {
      const from = fingers.get(e.pointerId)
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) closeSearch()
    }
    const onLift = (e: PointerEvent) => { fingers.delete(e.pointerId) }
    el?.addEventListener('pointerdown', onTouch, true)
    window.addEventListener('pointermove', onDrag, true)
    window.addEventListener('pointerup', onLift, true)
    window.addEventListener('pointercancel', onLift, true)
    el?.addEventListener('wheel', onTouch, { capture: true, passive: true })
    if (!getSelected() && !touched.current) void goToMe()
    // 長く離れてから戻ったときも、開き直したのと同じに扱う
    let hiddenAt = 0
    const onVisible = () => {
      // 検索窓に入力の印を残したまま離れると、戻ったときに文字入力の画面がおかしくなることがあるので、外しておく
      if (document.hidden) { hiddenAt = Date.now(); blurSearch(); return }
      const long = !!hiddenAt && Date.now() - hiddenAt >= AWAY_MS
      if (long) touched.current = false
      // 離れている間に移動していることがあるので、現在地を取り直してから動かす（「ここから○km」や近い順にも使う）
      if (long || meAge() > ME_FRESH_MS) void locateIfAllowed().then(() => { if (long) void goToMe() })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      el?.removeEventListener('pointerdown', onTouch, true)
      el?.removeEventListener('wheel', onTouch, true)
      window.removeEventListener('pointermove', onDrag, true)
      window.removeEventListener('pointerup', onLift, true)
      window.removeEventListener('pointercancel', onLift, true)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // 文字入力の画面（キーボード）だけが消えて、検索窓に入力の印が残ることがある（iPhoneで画面を撮ったあとなど）。
  // そのまま検索窓を押しても「入力中」のままで、キーボードが出直さないことがあるので、印を外して最初からにする
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv || !suggesting || wide) return
    let seen = false, timer = 0
    const check = () => {
      const open = document.documentElement.clientHeight - vv.height > 120
      window.clearTimeout(timer)
      if (open) seen = true
      // キーボードの切り替えで一瞬だけ消えるのは数えない
      else if (seen) timer = window.setTimeout(() => { seen = false; blurSearch() }, 600)
    }
    check()
    vv.addEventListener('resize', check)
    return () => { window.clearTimeout(timer); vv.removeEventListener('resize', check) }
  }, [suggesting, wide])

  // 検索窓に入った。言葉が空のあいだは、付近のスポットを近い順に出す。
  // 基準は、現在地が地図に見えていれば現在地、見えていなければ地図の中心（地図を動かして別の土地を見ているとき）
  // スポットの詳細や「この範囲」の一覧が開いていれば閉じて、検索に移る（開いたままだと候補を出す場所が無い。登録した直後もこの形）
  const openSuggest = () => {
    // 編集の書きかけがあれば、たずねる。答えたあと検索窓に戻って、もう一度たずねることがないよう、先に入力の印を外す
    if (hasUnsaved()) blurSearch()
    leave(startSuggest)
  }
  const startSuggest = () => {
    collapse()
    select(null)
    setAreaOpen(false)
    const e = engine.current
    if (e) {
      const m = getMe()
      if (m && e.contains([m.lng, m.lat])) setOrigin({ ...m, isMe: true })
      else { const [lng, lat] = e.getView().center; setOrigin({ lat, lng, isMe: false }) }
    }
    setSuggesting(true)
  }

  // ＋ボタン: 中央のピンで場所を決める。検索窓に言葉があれば、名前として入れておく
  const startPlacing = () => replaceDraft(() => { endSearch(); select(null); setAdding(null); setPlacing(true) })
  const placeHere = () => {
    const e = engine.current
    if (!e) return
    const [lng, lat] = e.getView().center
    setPlacing(false)
    setAdding(startAdding({ lat, lng, name: getFilters().q.trim() || undefined }, true))
    if (!wide) e.flyTo([lng, lat], e.getView().zoom, lift(0.3))
  }

  // 「すべて表示」: いまの条件に合うスポットが全部見える位置へ動かす
  const goToResults = () => {
    if (!ready || !shown.length) return
    engine.current?.fitTo(shown.map((s) => [s.lng, s.lat] as LngLat), wide)
  }

  const onLocate = async () => {
    setLocating(true)
    const p = await locate()
    setLocating(false)
    if (!p) { showToast('現在地を取得できませんでした。端末の設定で位置情報を許可してください', 'error'); return }
    engine.current?.flyTo([p.lng, p.lat], Math.max(engine.current.getView().zoom, ME_ZOOM))
  }

  // 候補からGoogleマップの場所を選んだ。地図をそこへ動かして、まず小さいカードだけを出す
  // （周辺の建物や道を確かめてから登録できるように。登録の画面は、カードの「登録」で開く）
  const onPickPlace = (hit: AddTarget) => {
    blurSearch()
    replaceDraft(() => {
      endSearch()
      setPlacing(false)
      select(null)
      const e = engine.current
      setAdding(startAdding(hit, false))
      // カードが出てから、その高さに合わせて寄せる
      requestAnimationFrame(() => requestAnimationFrame(() => e?.flyTo([hit.lng, hit.lat], Math.max(e.getView().zoom, 16), liftToGap())))
    })
  }
  // 引いた縮尺（広い範囲が見えている）のときは、見えている範囲に寄せずに全国から探す
  const searchBias = () => {
    const e = engine.current
    return e && e.getView().zoom >= 9 ? e.getBounds() : null
  }

  const suggest = (inline: boolean) => (
    <SearchSuggest
      q={q}
      matches={shown}
      origin={origin}
      getBias={searchBias}
      inline={inline}
      onOpenSpot={(id) => { endSearch(); setPlacing(false); showOnMap(id) }}
      onPickPlace={onPickPlace}
    />
  )
  // 登録したスポットが、かけてある絞り込みで地図から消えてしまうなら、絞り込みを外して見せる
  const onSaved = (s: Spot) => {
    const f = { ...getFilters(), q: '' }
    const hidden = !applyFilters([s], f, null).length
    setFilters(hidden ? { q: '', region: '', pref: '', genre: '' } : { q: '' })
    if (hidden) showToast('登録したスポットが見えるように、絞り込みを解除しました')
  }
  // 登録する場所のピンが、地図の外（スマホではカードの後ろも）に出ているか
  // （選んだ直後は、地図が動き終わって範囲を測り直すまで判定しない）
  const viewAtStart = useRef(view)
  useEffect(() => { viewAtStart.current = view }, [adding?.at]) // eslint-disable-line react-hooks/exhaustive-deps
  const pinAway = !!adding && !!view && view !== viewAtStart.current && !(
    adding.at.lng >= view.bounds.west && adding.at.lng <= view.bounds.east && adding.at.lat <= view.bounds.north
    && adding.at.lat >= view.bounds.south + (wide ? 0 : (view.bounds.north - view.bounds.south) * 0.22))
  const backToPin = () => {
    const e = engine.current
    if (adding && e) e.flyTo([adding.at.lng, adding.at.lat], Math.max(e.getView().zoom, 16), liftToGap())
  }
  const collapse = () => setAdding((a) => a && { ...a, open: false })
  // 登録の画面か、小さいカード。スポットの詳細を見ているあいだはカードを出さず、閉じたらまた出す
  const addSheet = (panel: boolean) => adding && (adding.open ? (
    <AddSpotSheet
      key={`${adding.at.lat},${adding.at.lng}`}
      at={adding.at}
      draft={adding.draft}
      onChange={(patch) => setAdding((a) => a && { ...a, draft: { ...a.draft, ...patch } })}
      onCollapse={collapse}
      onClose={() => setAdding(null)}
      onSaved={onSaved}
      panel={panel}
    />
  ) : !selected && (panel || !suggesting) && (
    <AddSpotCard at={adding.at} draft={adding.draft} written={written} away={pinAway} onBack={backToPin} onOpenSpot={select} onOpen={() => { endSearch(); setAdding({ ...adding, open: true }) }} onClose={() => setAdding(null)} panel={panel} />
  ))

  // スマホ: 検索窓の下に候補の一覧を出しているか
  const listing = suggesting && !selected && !adding?.open && !areaOpen

  // 地図が暗い理由の、小さなお知らせ
  const note = resetAt > 0 && quotaNote && (
    <div className="mt-2 pl-3.5 rounded-2xl bg-ink-soft border border-ink-line shadow-md flex items-center text-xs leading-relaxed">
      <p className="flex-1 py-2">地図の1日の上限に達したため、暗く表示しています。{new Date(resetAt).toDateString() === new Date().toDateString() ? '今日' : '明日'}の{new Date(resetAt).getHours()}時ごろに戻ります。</p>
      <button onClick={() => setQuotaNote(false)} aria-label="お知らせを閉じる" className="shrink-0 w-11 h-11 grid place-items-center text-ink-muted">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  )

  return (
    <div className="h-full flex">
      {/* パソコン: 地図の左に、検索・絞り込みと一覧。選んだスポットの詳細と、登録の画面もここに出す */}
      {wide && active && (
        <aside className="relative z-10 shrink-0 w-[400px] h-full flex flex-col bg-ink border-r border-ink-line">
          <div className="shrink-0 px-3 pt-3 pb-2">
            <FilterBar placeholder="スポットや場所を検索" onSearchFocus={openSuggest} />
          </div>
          {/* 詳細と登録の画面は、この枠の中に重ねる。検索窓は隠さず、続けて次を探せるようにする */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div className="shrink-0 px-3 pb-2 flex items-center justify-between gap-2">
              <div role="group" aria-label="一覧に出す範囲" className="rounded-full bg-ink-card p-0.5 flex text-sm">
                {([[false, 'すべて', shown.length], [true, '地図の範囲', inView.length]] as const).map(([v, label, n]) => (
                  <button key={label} onClick={() => setAreaOnly(v)} aria-pressed={areaOnly === v} className={`px-3 h-9 rounded-full ${areaOnly === v ? 'bg-ink-soft shadow-sm font-medium' : 'text-ink-muted hover:text-ink-text'}`}>
                    {label} <span className="tabular-nums">{n.toLocaleString()}</span>
                  </button>
                ))}
              </div>
              {areaOnly ? <span className="pr-2 text-xs text-ink-muted">中心から近い順</span> : <SortChip />}
            </div>
          <SpotList
            list={areaOnly ? inView : shown}
            from={areaOnly ? view?.center : undefined}
            onPick={(id) => { if (areaOnly) select(id); else showOnMap(id) }}
            selectedId={selectedId}
            resetKey={areaOnly ? 'area' : filters}
            remember="side"
            header={suggest(true)}
            empty={areaOnly && shown.length > 0 ? (
              <div className="text-center py-14 px-6">
                <p className="text-ink-muted text-sm">地図の範囲にはありません。</p>
                <button onClick={goToResults} className="mt-4 h-11 px-5 rounded-full border border-ink-line text-sm font-medium text-accent-blue">{shown.length.toLocaleString()}件が見える位置へ動かす</button>
              </div>
            ) : undefined}
          />
          {selected && !adding?.open && <SpotPanel spot={selected} onClose={() => select(null)} />}
          {addSheet(true)}
          </div>
        </aside>
      )}
      {/* はみ出しを隠すのは、下へ引いたシートを、下のタブの裏へ滑り込ませるため */}
      <div data-map className="relative flex-1 min-w-0 h-full overflow-hidden">
      <div ref={box} className="absolute inset-0" />
      {!ready && !failed && <div className="absolute inset-0 grid place-items-center text-ink-muted"><Spinner className="w-7 h-7" /></div>}
      {failed && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-ink px-8 text-center">
          <div>
            <p className="font-semibold">地図を表示できません</p>
            <p className="text-sm text-ink-muted mt-2 leading-relaxed">
              {failed === 'key'
                ? 'Googleマップのキーが設定されていないか、このサイトでは使えない設定になっています。'
                : 'Googleマップを読み込めませんでした。通信できる場所でもう一度お試しください。'}
              <br />{wide ? '一覧とメモは、このままでも見られます。' : 'リストとメモは、このままでも見られます。'}
            </p>
            {failed === 'load' && (
              <button onClick={retryMap} disabled={retrying} className="mt-4 h-11 px-6 rounded-xl bg-accent-blue text-white font-medium disabled:opacity-60">{retrying ? '読み込んでいます…' : 'もう一度読み込む'}</button>
            )}
          </div>
        </div>
      )}
      {active && !failed && (
        <>
          {!wide && (
            <div className="absolute top-0 left-0 right-0 z-10 px-3 pointer-events-none" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
              <div ref={header} className="mx-auto max-w-lg short:max-w-3xl pointer-events-auto">
                <FilterBar placeholder="スポットや場所を検索" onSearchFocus={openSuggest} onSearchClose={listing ? endSearch : undefined}>
                  {listing && suggest(false)}
                </FilterBar>
                {!listing && note}
              </div>
            </div>
          )}
          {wide && note && <div className="absolute top-3 left-0 right-0 z-10 px-3 pointer-events-none"><div className="mx-auto max-w-lg pointer-events-auto">{note}</div></div>}
          {!placing && (wide || (!selected && !areaOpen && !adding && !suggesting)) && (
            <>
              {/* スマホ: 見えている範囲の一覧を開く。パソコンでは一覧が横にあるので、全体を見渡すボタンにする */}
              {/* 登録の途中は、検索の言葉で絞った件数と、地図に出ている点が合わないので出さない */}
              {adding ? null : shown.length === 0 ? (
                <button onClick={resetFilters} className="absolute left-3 bottom-9 z-10 h-12 px-4 rounded-full bg-ink-text text-ink shadow-lg text-sm font-medium">{q.trim() ? '登録済みにはありません' : '合うスポットがありません'} ・ 解除</button>
              ) : wide ? (
                <button onClick={goToResults} className="absolute left-3 bottom-9 z-10 h-10 px-4 rounded-full bg-ink-soft border border-ink-line shadow-md text-sm font-medium hover:bg-ink-card">{`${shown.length.toLocaleString()}件すべてを表示`}</button>
              ) : (
                <button onClick={() => { endSearch(); if (inView.length) setAreaOpen(true); else goToResults() }} className="absolute left-3 bottom-9 z-10 h-12 pl-3.5 pr-4 rounded-full bg-ink-soft border border-ink-line shadow-lg text-sm font-medium flex items-center gap-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="text-spot" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></svg>
                  {/* 範囲に無いときは、ある場所まで連れていく（0件の一覧を開かせない） */}
                  {inView.length ? `この範囲 ${inView.length.toLocaleString()}件` : `この範囲になし ・ ${shown.length.toLocaleString()}件を表示`}
                </button>
              )}
              <button
                onClick={startPlacing}
                aria-label="スポットを登録"
                title={hasMouse ? 'スポットを登録（地図の右クリックでも登録できます）' : 'スポットを登録（地図の長押しでも登録できます）'}
                className="absolute right-3 bottom-[6.25rem] z-10 w-12 h-12 rounded-full bg-accent-blue text-white shadow-lg grid place-items-center hover:opacity-90"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </button>
              <button
                onClick={() => void onLocate()}
                aria-label="現在地へ"
                title="現在地へ"
                className="absolute right-3 bottom-9 z-10 w-12 h-12 rounded-full bg-ink-soft border border-ink-line shadow-md grid place-items-center text-accent-blue hover:bg-ink-card"
              >
                {locating ? <Spinner /> : (
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                  </svg>
                )}
              </button>
            </>
          )}
          {placing && <PlacingBar onCancel={() => setPlacing(false)} onPlace={placeHere} />}
          {!wide && areaOpen && (
            <AreaSheet
              list={inView}
              total={shown.length}
              center={view?.center ?? null}
              hidden={!!selected || !!adding || placing}
              onPick={select}
              onFitAll={goToResults}
              onClose={() => { setAreaOpen(false); refreshView() }}
            />
          )}
          {!wide && selected && <SpotDock spot={selected} onClose={() => select(null)} />}
          {!wide && addSheet(false)}
        </>
      )}
      </div>
    </div>
  )
}
