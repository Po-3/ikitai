import { useEffect, useState } from 'react'
import { dismissToast, subscribeToasts, type ToastItem } from '../lib/toast'

/** アプリ共通のトースト表示領域。App.tsx直下に一度だけマウントする。 */
export default function ToastHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  useEffect(() => subscribeToasts(setToasts), [])
  // 読み上げに伝わるよう、中身が無いときも領域は置いておく（あとから領域ごと足すと読まれない端末がある）
  return (
    <div role="status" aria-live="polite" className="pointer-events-none absolute left-0 right-0 bottom-24 lg:bottom-8 z-[70] px-4 flex flex-col items-center gap-2">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismissToast(t.id)}
          className={`pointer-events-auto max-w-sm rounded-xl px-4 py-2.5 text-sm font-medium leading-snug shadow-xl text-center ${
            t.kind === 'error' ? 'bg-accent-red text-white' : t.kind === 'success' ? 'bg-accent-greenSolid text-white' : 'bg-ink-text text-ink'
          }`}
        >
          {t.message}
        </button>
      ))}
    </div>
  )
}
