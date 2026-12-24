import { useEffect, useState } from 'react'
import { dismissToast, subscribeToasts, type ToastItem } from '../lib/toast'

/** アプリ共通のトースト表示領域。App.tsx直下に一度だけマウントする。 */
export default function ToastHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  useEffect(() => subscribeToasts(setToasts), [])
  const buttons = toasts.filter((t) => t.action)
  const notes = toasts.filter((t) => !t.action)
  // 読み上げに伝わるよう、中身が無いときも領域は置いておく（あとから領域ごと足すと読まれない端末がある）
  return (
    <>
      {/* 下から出る詳細・登録の操作を隠さないよう、上に出す。すぐ次の操作ができるよう、失敗のほかは指を素通しする */}
      <div role="status" aria-live="polite" className="pointer-events-none absolute left-0 right-0 z-[70] px-4 flex flex-col items-center gap-2 top-[calc(env(safe-area-inset-top)+3.75rem)] lg:top-5 lg:left-[472px]">
        {notes.map((t) => t.kind === 'error' ? (
          <button key={t.id} onClick={() => dismissToast(t.id)} className="pointer-events-auto max-w-sm min-h-11 rounded-xl px-4 py-2.5 text-sm font-medium leading-snug shadow-xl text-center bg-accent-red text-white">{t.message}</button>
        ) : (
          <p key={t.id} className={`max-w-sm rounded-xl px-4 py-2.5 text-sm font-medium leading-snug shadow-xl text-center ${t.kind === 'success' ? 'bg-accent-greenSolid text-white' : 'bg-ink-text text-ink'}`}>{t.message}</p>
        ))}
      </div>
      {/* ボタンの付いたお知らせ（元に戻す など）は、指の届く下に出す */}
      <div role="status" aria-live="polite" className="pointer-events-none absolute left-0 right-0 bottom-24 lg:bottom-8 z-[70] px-4 flex flex-col items-center gap-2">
        {buttons.map((t) => (
          <div key={t.id} className="pointer-events-auto max-w-sm rounded-xl pl-4 pr-1.5 py-1.5 text-sm font-medium leading-snug shadow-xl bg-ink-text text-ink flex items-center gap-3">
            <span className="min-w-0 break-words">{t.message}</span>
            <button onClick={() => { dismissToast(t.id); t.action!.run() }} className="shrink-0 h-11 px-3.5 rounded-lg bg-ink text-ink-text font-semibold">{t.action!.label}</button>
          </div>
        ))}
      </div>
    </>
  )
}
