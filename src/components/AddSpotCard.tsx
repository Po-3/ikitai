import { replaceDraft } from '../lib/discard'
import { useBackClose } from '../lib/useBackClose'
import type { AddDraft, AddTarget } from './AddSpotSheet'

/**
 * 登録する前に、周辺の地図を確かめるための小さいカード。
 * 出ているあいだも地図は自由に動かせる。地図に触れても消えず、「×」（か端末の「戻る」）でだけ、登録をやめる。
 */
export default function AddSpotCard({ at, draft, written, onOpen, onClose, panel }: {
  at: AddTarget
  draft: AddDraft
  /** 登録画面に、もう何か書いてあるか */
  written: boolean
  onOpen: () => void
  onClose: () => void
  /** パソコン用: 地図に重ねず、横の一覧の下に出す */
  panel?: boolean
}) {
  const close = () => replaceDraft(onClose)
  useBackClose(close)
  return (
    <section
      data-sheet
      aria-label="登録する場所"
      className={panel
        ? 'shrink-0 bg-ink-soft border-t border-ink-line shadow-[0_-4px_20px_rgba(0,0,0,0.12)] p-4'
        : 'absolute left-3 right-3 bottom-4 z-20 mx-auto max-w-md rounded-3xl bg-ink-soft border border-ink-line shadow-xl p-4'}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-accent-blue">{written ? '未登録 ・ 書きかけあり' : '未登録'}</p>
          <h2 className="mt-0.5 font-semibold leading-snug line-clamp-2 break-words">{draft.name.trim() || '名前はまだありません'}</h2>
          <p className="mt-0.5 text-sm text-ink-muted leading-snug line-clamp-2 break-words">{at.address || '地図で選んだ場所'}</p>
        </div>
        <button onClick={close} aria-label="登録をやめる" title="登録をやめる" className="shrink-0 w-11 h-11 -mt-1.5 -mr-1.5 grid place-items-center text-ink-muted">
          <span className="w-9 h-9 grid place-items-center rounded-full bg-ink-card">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </span>
        </button>
      </div>
      <button onClick={onOpen} className="mt-3 w-full h-12 rounded-xl font-medium text-white bg-accent-blue">{written ? '登録の続き' : '登録'}</button>
    </section>
  )
}
