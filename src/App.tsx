import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import DiscardDialog from './components/DiscardDialog'
import Trouble from './components/Trouble'
import ImportFlow, { ImportDialogs } from './components/ImportFlow'
import LoginForm from './components/LoginForm'
import { SpotModal } from './components/SpotSheet'
import Spinner from './components/Spinner'
import TabBar, { SideRail } from './components/TabBar'
import SyncToast from './components/SyncToast'
import ToastHost from './components/ToastHost'
import UpdateBanner from './components/UpdateBanner'
import { isPrefLookupOn, runPrefLookup } from './lib/pref'
import { loadSpots, locateIfAllowed, useLoaded, useLoadFailed, useSpots } from './lib/store'
import { hasSupabase } from './lib/supabase'
import { initSync, useSync } from './lib/sync'
import { select, useSelected } from './lib/ui'
import { useIsWide } from './lib/useWide'
import ListView from './views/ListView'
import MapView from './views/MapView'
import SettingsView from './views/SettingsView'

const STARTED_KEY = 'ik-started'

const card = 'w-full text-left rounded-2xl bg-ink-soft border border-ink-line px-4 py-4 flex items-center gap-3 active:bg-ink-card hover:bg-ink-card'
const back = 'self-start -ml-2 px-2 min-h-11 text-accent-blue text-[0.9375rem]'

/**
 * 何も入っていないときの最初の画面。
 * 1台目は「はじめて使う」（マイマップのKMLを読み込む）、2台目からは「ほかの端末で使っている」（ログインして同期）。
 * どちらの端末でも迷わないよう、最初にこの2つを同じ大きさで並べる。
 */
function Welcome({ onDone }: { onDone: () => void }) {
  const sync = useSync()
  const [path, setPath] = useState<'' | 'new' | 'login'>(hasSupabase ? '' : 'new')

  // ログインできたら、最初の同期が終わるのを待ってから、ふつうの画面へ進む
  // （スポットが入った時点でこの画面は外れる。クラウドが空のときも、ここで進める）
  const syncedOnce = !!sync.email && !sync.running && !!(sync.okAt || sync.error)
  useEffect(() => { if (syncedOnce) onDone() }, [syncedOnce]) // eslint-disable-line react-hooks/exhaustive-deps

  const frame = (children: ReactNode) => (
    <div className="h-full overflow-y-auto">
      <div className="min-h-full mx-auto max-w-md px-6 py-10 flex flex-col justify-center">{children}</div>
    </div>
  )

  if (sync.email) {
    return frame(
      <div className="text-center" role="status" aria-live="polite">
        <Spinner className="w-7 h-7 mx-auto text-ink-muted" />
        <p className="mt-4 font-semibold">ログインしました</p>
        <p className="mt-1.5 text-sm text-ink-muted leading-relaxed">スポットとメモを、この端末に取り込んでいます…</p>
      </div>,
    )
  }

  if (path === 'new') {
    return frame(
      <>
        {hasSupabase && <button onClick={() => setPath('')} className={back}>‹ 戻る</button>}
        <h1 className="mt-2 text-2xl font-bold">はじめて使う</h1>
        <p className="mt-3 text-ink-muted leading-relaxed">Googleマイマップの「行きたいところ」を読み込んで、地図とメモで見返せるようにします。</p>
        <ol className="mt-6 space-y-3 text-[0.9375rem] leading-relaxed">
          <li><span className="font-semibold">1.</span> マイマップを開き、地図名の右の「︙」から「KML/KMZ にエクスポート」を選びます。</li>
          <li><span className="font-semibold">2.</span>「KMZ ではなく KML にエクスポート」にチェックを入れて、ダウンロードします。</li>
          <li><span className="font-semibold">3.</span> 下のボタンから、そのファイルを選びます。</li>
        </ol>
        <ImportFlow className="mt-8 w-full h-12 rounded-xl bg-accent-blue text-white font-semibold disabled:opacity-60">KMLファイルを選ぶ</ImportFlow>
        <button onClick={onDone} className="mt-3 w-full h-11 rounded-xl border border-ink-line text-ink-muted text-sm">読み込まずに始める</button>
        <p className="mt-6 text-xs text-ink-muted leading-relaxed">読み込んだスポットとメモは、この端末の中に保存されます。{hasSupabase && 'ほかの端末でも使うときは、読み込んだあとに「設定」の「同期」でログインします。'}</p>
      </>,
    )
  }

  if (path === 'login') {
    return frame(
      <>
        <button onClick={() => setPath('')} className={back}>‹ 戻る</button>
        <h1 className="mt-2 text-2xl font-bold">ログインして同期</h1>
        <p className="mt-3 text-ink-muted leading-relaxed">ほかの端末と同じメールアドレスでログインすると、スポットとメモがこの端末にも入ります。</p>
        <div className="mt-5 -mx-2 rounded-2xl bg-ink-soft border border-ink-line overflow-hidden"><LoginForm /></div>
        <p className="mt-4 text-xs text-ink-muted leading-relaxed">先に、いま使っている端末でログインしておく必要があります（「設定」の「同期」）。パスワードも、そこで決められます。</p>
      </>,
    )
  }

  return frame(
    <>
      <img src="./icon-192.png" alt="" className="w-16 h-16 mb-4" />
      <h1 className="text-2xl font-bold">行きたいところ</h1>
      <p className="mt-3 text-ink-muted leading-relaxed">行きたい場所を、地図とメモで管理します。</p>
      <div className="mt-7 space-y-3">
        <button onClick={() => setPath('new')} className={card}>
          <span className="flex-1 min-w-0">
            <span className="block font-semibold">はじめて使う</span>
            <span className="block mt-0.5 text-sm text-ink-muted leading-snug">Googleマイマップから書き出したKMLを読み込んで始めます。</span>
          </span>
          <span className="text-ink-muted" aria-hidden="true">›</span>
        </button>
        <button onClick={() => setPath('login')} className={card}>
          <span className="flex-1 min-w-0">
            <span className="block font-semibold">ほかの端末で使っている</span>
            <span className="block mt-0.5 text-sm text-ink-muted leading-snug">ログインして、パソコンやスマホと同じ内容にします。</span>
          </span>
          <span className="text-ink-muted" aria-hidden="true">›</span>
        </button>
      </div>
    </>,
  )
}

export default function App() {
  const loaded = useLoaded()
  const loadFailed = useLoadFailed()
  const spots = useSpots()
  const selectedId = useSelected()
  const { pathname } = useLocation()
  const [started, setStarted] = useState(() => { try { return localStorage.getItem(STARTED_KEY) === '1' } catch { return false } })
  const onMap = pathname === '/map'
  // 広い画面（パソコン）では、左に縦のメニューを置き、一覧と地図を横に並べる。狭い画面（スマホ）では下のタブ
  const wide = useIsWide()
  const selected = selectedId ? spots.find((s) => s.id === selectedId) : undefined

  // スポットを読み込んでから、ログイン中ならクラウドと同期する
  useEffect(() => { void loadSpots().then(() => initSync()); void locateIfAllowed() }, [])
  // 前回の途中で止まった都道府県の判定を、許可済みなら続きから
  useEffect(() => { if (loaded && isPrefLookupOn()) void runPrefLookup() }, [loaded])
  // 地図以外のタブへ移ったら、地図で選んでいたものは外す（「地図で見る」で地図へ移るときは残す）
  useEffect(() => { if (!onMap) select(null) }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  // 消したスポットを選んだままにしない
  useEffect(() => { if (selectedId && loaded && !selected) select(null) }, [selectedId, selected, loaded])

  if (loadFailed) {
    return (
      <Trouble title="スポットを読み込めませんでした">
        端末の空き容量が足りないか、ブラウザの設定（プライベートブラウズなど）で保存が止められている可能性があります。登録したスポットを消すことはしていません。
      </Trouble>
    )
  }
  if (!loaded) return <div className="h-full grid place-items-center text-ink-muted"><Spinner className="w-7 h-7" /></div>

  const skip = () => { try { localStorage.setItem(STARTED_KEY, '1') } catch { /* 保存できなくても、この起動中は進める */ } setStarted(true) }

  return (
    <div className="h-full flex relative">
      {!spots.length && !started ? (
        <div className="flex-1 min-w-0"><Welcome onDone={skip} /></div>
      ) : (
        <>
          {wide && <SideRail />}
          <div className="flex-1 min-w-0 h-full flex flex-col relative">
          <main className="flex-1 min-h-0 relative">
            {/* 地図は作り直すと重い（背景の読み込みからやり直しになる）ので、ほかのタブにいる間も隠して残す */}
            <div className={`absolute inset-0 ${onMap ? '' : 'invisible pointer-events-none'}`} aria-hidden={!onMap}>
              <MapView active={onMap} />
            </div>
            {!onMap && (
              <div className="absolute inset-0 bg-ink">
                <Routes>
                  {/* パソコンでは一覧が地図の横に出ているので、「リスト」の画面は地図へ送る */}
                  <Route path="/list" element={wide ? <Navigate to="/map" replace /> : <ListView />} />
                  <Route path="/settings" element={<SettingsView />} />
                  <Route path="*" element={<Navigate to="/map" replace />} />
                </Routes>
              </div>
            )}
          </main>
          <UpdateBanner />
          {!wide && <TabBar />}
          </div>
          {!onMap && selected && <SpotModal key={selected.id} spot={selected} onClose={() => select(null)} />}
        </>
      )}
      <ImportDialogs />
      <DiscardDialog />
      <SyncToast />
      <ToastHost />
    </div>
  )
}
