import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import ImportFlow, { ImportDialogs } from './components/ImportFlow'
import { SpotModal } from './components/SpotSheet'
import Spinner from './components/Spinner'
import TabBar, { SideRail } from './components/TabBar'
import SyncToast from './components/SyncToast'
import ToastHost from './components/ToastHost'
import UpdateBanner from './components/UpdateBanner'
import { isPrefLookupOn, runPrefLookup } from './lib/pref'
import { loadSpots, locateIfAllowed, useLoaded, useSpots } from './lib/store'
import { hasSupabase } from './lib/supabase'
import { initSync } from './lib/sync'
import { select, useSelected } from './lib/ui'
import { useIsWide } from './lib/useWide'
import ListView from './views/ListView'
import MapView from './views/MapView'
import SettingsView from './views/SettingsView'

const STARTED_KEY = 'ik-started'

/** 何も入っていないときの最初の画面 */
function Welcome({ onSkip, onLogin }: { onSkip: () => void; onLogin: () => void }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="min-h-full mx-auto max-w-md px-6 py-10 flex flex-col justify-center">
        <h1 className="text-2xl font-bold">行きたいところ</h1>
        <p className="mt-3 text-ink-muted leading-relaxed">Googleマイマップの「行きたいところ」を読み込んで、地図とメモで見返せるようにします。</p>
        <ol className="mt-6 space-y-3 text-[0.9375rem] leading-relaxed">
          <li><span className="font-semibold">1.</span> マイマップを開き、地図名の右の「︙」から「KML/KMZ にエクスポート」を選びます。</li>
          <li><span className="font-semibold">2.</span>「KMZ ではなく KML にエクスポート」にチェックを入れて、ダウンロードします。</li>
          <li><span className="font-semibold">3.</span> 下のボタンから、そのファイルを選びます。</li>
        </ol>
        <ImportFlow className="mt-8 w-full h-12 rounded-xl bg-accent-blue text-white font-semibold disabled:opacity-60">KMLファイルを選ぶ</ImportFlow>
        <button onClick={onSkip} className="mt-3 w-full h-11 rounded-xl border border-ink-line text-ink-muted text-sm">読み込まずに始める</button>
        {hasSupabase && (
          <button onClick={onLogin} className="mt-3 w-full h-11 rounded-xl border border-ink-line text-accent-blue text-sm font-medium">ほかの端末で使っている → ログインして同期</button>
        )}
        <p className="mt-6 text-xs text-ink-muted leading-relaxed">読み込んだスポットとメモは、この端末の中に保存されます。設定でログインしたときだけ、クラウドにも預けて、ほかの端末と揃えます。</p>
      </div>
    </div>
  )
}

export default function App() {
  const loaded = useLoaded()
  const spots = useSpots()
  const selectedId = useSelected()
  const { pathname } = useLocation()
  const navigate = useNavigate()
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

  if (!loaded) return <div className="h-full grid place-items-center text-ink-muted"><Spinner className="w-7 h-7" /></div>

  const skip = () => { try { localStorage.setItem(STARTED_KEY, '1') } catch { /* 保存できなくても、この起動中は進める */ } setStarted(true) }

  return (
    <div className="h-full flex relative">
      {!spots.length && !started ? (
        <div className="flex-1 min-w-0"><Welcome onSkip={skip} onLogin={() => { skip(); navigate('/settings') }} /></div>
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
      <SyncToast />
      <ToastHost />
    </div>
  )
}
