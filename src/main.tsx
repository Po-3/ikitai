import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './index.css'
// 画面を描く前に読み込む: メールのリンクから戻ってきたときのログインの情報を、アドレスから抜き取る
import './lib/supabase'
import App from './App'
import { initAppUpdate } from './lib/appUpdate'
import { initTheme } from './lib/theme'
import { ErrorBoundary } from './components/Trouble'

initTheme()

// アプリの更新。使っている最中には読み込み直さない（詳しくは lib/appUpdate.ts）
initAppUpdate()

// StrictMode は外す: 開発時の二重マウントで MapLibre の地図が二重に作られて不安定になるため。
ReactDOM.createRoot(document.getElementById('root')!).render(
  <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <ErrorBoundary><App /></ErrorBoundary>
  </HashRouter>,
)
