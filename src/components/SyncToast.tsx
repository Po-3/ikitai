import { useEffect, useRef, useState } from 'react'
import { useSync } from '../lib/sync'
import Spinner from './Spinner'

type Phase = 'idle' | 'sending' | 'done' | 'failed'

/**
 * 変えた内容をクラウドへ送っている間、画面の中央に「同期しています」を出す。
 * 送り終わる前にアプリを閉じると、次にこの端末を開くまでほかの端末に届かないので、終わったことが分かるようにする。
 * 操作のじゃまにならないよう、押せない（下の画面をそのまま触れる）。ログインしていなければ出さない。
 */
export default function SyncToast() {
  const { email, sending, error } = useSync()
  const [phase, setPhase] = useState<Phase>('idle')
  const was = useRef(false)

  useEffect(() => {
    if (!email) { was.current = false; setPhase('idle'); return }
    if (sending) { was.current = true; setPhase('sending'); return }
    if (!was.current) return
    was.current = false
    setPhase(error ? 'failed' : 'done')
  }, [email, sending, error])

  useEffect(() => {
    if (phase !== 'done' && phase !== 'failed') return
    const t = window.setTimeout(() => setPhase('idle'), phase === 'done' ? 1200 : 4000)
    return () => window.clearTimeout(t)
  }, [phase])

  // 読み上げに伝わるよう、中身が無いときも領域は置いておく
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-0 z-[65] flex items-center justify-center px-6">
      {phase !== 'idle' && (
        <div className={`max-w-xs rounded-2xl px-5 py-3.5 text-sm font-medium leading-snug shadow-xl flex items-center gap-2.5 text-white ${phase === 'failed' ? 'bg-accent-red' : 'bg-black/80'}`}>
          {phase === 'sending' && <><Spinner className="w-5 h-5 shrink-0" /><span>同期しています…</span></>}
          {phase === 'done' && (
            <>
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              <span>同期しました</span>
            </>
          )}
          {phase === 'failed' && <span>まだ同期できていません。つながったら、もう一度送ります。</span>}
        </div>
      )}
    </div>
  )
}
