import { useEffect, useMemo, useRef, useState } from 'react'
import AddSpotSheet, { type AddTarget } from '../components/AddSpotSheet'
import FilterBar from '../components/FilterBar'
import SearchSuggest from '../components/SearchSuggest'
import SpotList from '../components/SpotList'
import { SpotDock, SpotPanel } from '../components/SpotSheet'
import Spinner from '../components/Spinner'
import { getFilters, setFilters, useFiltered, useFilters } from '../lib/filters'
import { createMap, type LngLat, type MapEngine } from '../lib/mapEngine'
import { getMe, locate, useMe, useSpots } from '../lib/store'
import { showToast } from '../lib/toast'
import { hasGoogleKey } from '../lib/google'
import { getSelected, select, showOnMap, useFlyTick, useSelected } from '../lib/ui'
import { hasMouse, useIsWide } from '../lib/useWide'

// 前回見ていた位置。縮尺はGoogleマップの数え方
const VIEW_KEY = 'ik-gmap-view'
// 現在地から始めるときの縮尺（まわり数kmが入る）
const ME_ZOOM = 13
// ほかのアプリからこれだけ時間をあけて戻ったら、開き直したのと同じに扱って現在地へ戻す
const AWAY_MS = 30 * 60 * 1000
// 最初は日本全体が入る縮尺
const JAPAN: { center: LngLat; zoom: number } = { center: [137.2, 37.6], zoom: 5 }

function savedView(): { center: LngLat; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as { center: LngLat; zoom: number } | null
    if (v && Number.isFinite(v.center?.[0]) && Number.isFinite(v.center?.[1]) && Number.isFinite(v.zoom)) return v
  } catch { /* 壊れていたら初期位置から */ }
  return JAPAN
}

/** 地図。アプリを開いている間は作り直さず、ほかのタブにいる間は隠しておく（active=false） */
export default function MapView({ active }: { active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const engine = useRef<MapEngine | null>(null)
  const [ready, setReady] = useState(false)
  const [adding, setAdding] = useState<AddTarget | null>(null)
  // 検索窓の下の候補の一覧を出しているか
  const [suggesting, setSuggesting] = useState(false)
  const [locating, setLocating] = useState(false)
  // 検索窓をタップしたときに「近い順」を出す基準の場所
  const [origin, setOrigin] = useState<{ lat: number; lng: number; isMe: boolean } | null>(null)
  // 地図に触ったか。現在地が分かるのが遅れたとき、動かしたあとの地図を勝手に戻さないため
  const touched = useRef(false)
  // 地図を出せない理由。'key' はキーが無い・使えない、'load' は通信などで読み込めない
  const [failed, setFailed] = useState<'' | 'key' | 'load'>(hasGoogleKey ? '' : 'key')
  const [attempt, setAttempt] = useState(0)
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
  const selectedId = useSelected()
  const flyTick = useFlyTick()
  const me = useMe()
  const selected = useMemo(() => spots.find((s) => s.id === selectedId) ?? null, [spots, selectedId])

  useEffect(() => {
    if (!hasGoogleKey) return
    let dead = false
    setFailed('')
    // 現在地がもう分かっていれば、そこから始める（分かるのが後になったら、分かった時点で動かす）
    const at = getSelected() ? null : getMe()
    const v = at ? { center: [at.lng, at.lat] as LngLat, zoom: ME_ZOOM } : savedView()
    void createMap({
      container: box.current!,
      center: v.center,
      zoom: v.zoom,
      onSpotClick: (id) => { setSuggesting(false); select(id) },
      onBlankClick: () => { setSuggesting(false); select(null) },
      onLongPress: ([lng, lat]) => {
        setSuggesting(false)
        // 開いていたスポットの詳細は閉じる（登録の画面の下に残さない）
        select(null)
        // 検索窓に言葉が入っていれば、名前として入れておく（打ち直さずに済むように）
        setAdding({ lat, lng, name: getFilters().q.trim() || undefined })
        // 登録の画面に隠れないよう、押した場所を画面の上のほうへ寄せる（縮尺は変えない）
        // パソコンでは登録の画面が地図に重ならないので、地図は動かさない
        const e = engine.current
        if (!wideRef.current) e?.flyTo([lng, lat], e.getView().zoom, lift(0.3))
      },
      onError: () => setFailed('key'),
      onMoveEnd: () => {
        const e = engine.current
        if (!e) return
        try { localStorage.setItem(VIEW_KEY, JSON.stringify(e.getView())) } catch { /* 保存できなくても動く */ }
      },
    }).then((e) => {
      if (dead) { e.destroy(); return }
      engine.current = e
      setReady(true)
    }).catch(() => { if (!dead) setFailed('load') })
    return () => { dead = true; engine.current?.destroy(); engine.current = null; setReady(false) }
  }, [attempt])

  // 絞り込みの結果を点にする。選んでいるスポットは、絞り込みから外れていても点を残す
  useEffect(() => {
    if (!ready) return
    const list = selected && !shown.includes(selected) ? [...shown, selected] : shown
    engine.current?.setDots(list.map((s) => ({ id: s.id, lng: s.lng, lat: s.lat })))
  }, [ready, shown, selected])

  // 選んだスポットにピンを立て、下のシートに隠れない位置へ寄せる
  const lastFly = useRef(0)
  useEffect(() => {
    const e = engine.current
    if (!ready || !e) return
    if (!selected) { e.select(null); return }
    const c: LngLat = [selected.lng, selected.lat]
    e.select(c)
    const fromList = flyTick !== lastFly.current
    lastFly.current = flyTick
    const offset = lift(0.2)
    if (fromList) e.flyTo(c, Math.max(e.getView().zoom, 15), offset)
    else e.flyTo(c, e.getView().zoom, offset)
  }, [ready, selected?.id, flyTick]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ready) engine.current?.setMe(me ? [me.lng, me.lat] : null) }, [ready, me])
  // パソコンでは、拡大・縮小のボタンを出す（スマホは2本指で足りるので出さない）
  useEffect(() => { if (ready) engine.current?.setDesktop(wide) }, [ready, wide])

  // 登録しようとしている場所にも、ピンを立てて見せる
  useEffect(() => {
    const e = engine.current
    if (!ready || !e) return
    if (adding) e.select([adding.lng, adding.lat])
    // 登録をやめたら、ピンは選んでいるスポットへ戻す（無ければ消す）
    else e.select(selected ? [selected.lng, selected.lat] : null)
  }, [ready, adding]) // eslint-disable-line react-hooks/exhaustive-deps

  // 初めて開いたとき（前回の位置が無いとき）は、登録したスポットが全部入る位置から始める。
  // 画面の幅で入る範囲が変わるので、決め打ちの縮尺にはしない
  const firstFit = useRef(localStorage.getItem(VIEW_KEY) == null)
  useEffect(() => {
    if (!ready || !firstFit.current || !spots.length) return
    firstFit.current = false
    engine.current?.fitTo(spots.map((s) => [s.lng, s.lat] as LngLat), wideRef.current)
  }, [ready, spots])

  // 地図を開いたら、現在地から始める。位置情報が使えないときは、前回見ていた位置のまま。
  // スポットを選んでいる・登録の途中・もう地図を動かした、のどれかなら動かさない
  const goToMe = async () => {
    const p = getMe() ?? await locate()
    const e = engine.current
    if (!p || !e || touched.current || getSelected() || addingRef.current) return
    e.flyTo([p.lng, p.lat], ME_ZOOM)
  }
  const addingRef = useRef(false)
  addingRef.current = !!adding
  useEffect(() => {
    if (!ready) return
    const el = box.current
    const onTouch = () => { touched.current = true }
    el?.addEventListener('pointerdown', onTouch, true)
    if (!getSelected()) void goToMe()
    // 長く離れてから戻ったときも、開き直したのと同じに扱う
    let hiddenAt = 0
    const onVisible = () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) { touched.current = false; void goToMe() }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { el?.removeEventListener('pointerdown', onTouch, true); document.removeEventListener('visibilitychange', onVisible) }
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // 検索窓に入った。言葉が空のあいだは、付近のスポットを近い順に出す。
  // 基準は、現在地が地図に見えていれば現在地、見えていなければ地図の中心（地図を動かして別の土地を見ているとき）
  const openSuggest = () => {
    const e = engine.current
    if (e) {
      const m = getMe()
      if (m && e.contains([m.lng, m.lat])) setOrigin({ ...m, isMe: true })
      else { const [lng, lat] = e.getView().center; setOrigin({ lat, lng, isMe: false }) }
    }
    setSuggesting(true)
  }

  // 件数のボタン: いまの条件に合うスポットが全部見える位置へ動かす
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

  // 候補からGoogleマップの場所を選んだ。地図をそこへ動かして、登録の画面を出す
  const onPickPlace = (hit: AddTarget) => {
    setSuggesting(false)
    const e = engine.current
    e?.flyTo([hit.lng, hit.lat], Math.max(e.getView().zoom, 16), lift(0.3))
    setAdding(hit)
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
      onOpenSpot={(id) => { setSuggesting(false); showOnMap(id) }}
      onPickPlace={onPickPlace}
    />
  )
  const addSheet = (panel: boolean) => adding && (
    <AddSpotSheet key={`${adding.lat},${adding.lng}`} at={adding} panel={panel} onClose={() => setAdding(null)} onSaved={() => setFilters({ q: '' })} />
  )

  return (
    <div className="h-full flex">
      {/* パソコン: 地図の左に、検索・絞り込みと一覧。選んだスポットの詳細と、登録の画面もここに出す */}
      {wide && active && (
        <aside className="relative z-10 shrink-0 w-[400px] h-full flex flex-col bg-ink border-r border-ink-line">
          <div className="shrink-0 px-3 pt-3 pb-2">
            <FilterBar showSort placeholder="スポットを検索・場所を探して登録" onSearchFocus={openSuggest} />
            <p className="text-xs text-ink-muted mt-2 px-1 flex items-center justify-between gap-3">
              <span aria-live="polite">{shown.length.toLocaleString()}件</span>
              <span>{hasMouse ? '「/」で検索 ・ 地図を右クリックで登録' : '地図を長押しで登録'}</span>
            </p>
          </div>
          <SpotList list={shown} onPick={showOnMap} selectedId={selectedId} resetKey={filters} header={suggest(true)} />
          {selected && !adding && <SpotPanel spot={selected} onClose={() => select(null)} />}
          {addSheet(true)}
        </aside>
      )}
      <div className="relative flex-1 min-w-0 h-full">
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
              <button onClick={() => setAttempt((n) => n + 1)} className="mt-4 h-11 px-6 rounded-xl bg-accent-blue text-white font-medium">もう一度読み込む</button>
            )}
          </div>
        </div>
      )}
      {active && !failed && (
        <>
          {!wide && (
            <div className="absolute top-0 left-0 right-0 z-10 px-3 pointer-events-none" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
              <div className="mx-auto max-w-lg pointer-events-auto">
                <FilterBar placeholder="スポットを検索・場所を探して登録" onSearchFocus={openSuggest}>
                  {suggesting && !selected && !adding && suggest(false)}
                </FilterBar>
              </div>
            </div>
          )}
          {(wide || !selected) && (
            <>
              <button
                onClick={goToResults}
                className="absolute left-3 bottom-9 z-10 h-10 px-4 rounded-full bg-ink-soft border border-ink-line shadow-md text-sm font-medium hover:bg-ink-card"
                aria-label={`表示中 ${shown.length}件。押すと全部が見える位置へ動かします`}
              >
                {wide && shown.length ? `${shown.length.toLocaleString()}件すべてを表示` : `${shown.length.toLocaleString()}件`}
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
          {!wide && selected && <SpotDock spot={selected} onClose={() => select(null)} />}
          {!wide && addSheet(false)}
        </>
      )}
      </div>
    </div>
  )
}
