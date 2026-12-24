import { useBottomSheetDrag } from '../lib/useBottomSheetDrag'
import { useBackClose } from '../lib/useBackClose'
import { useDialogFocus } from '../lib/useDialogFocus'

/** 破壊的操作などの確認を統一UIで行うボトムシート。全画面で共通利用する。 */
export default function ConfirmSheet({
  title, message, confirmLabel = '実行', cancelLabel = 'キャンセル', danger, onConfirm, onCancel,
}: {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const drag = useBottomSheetDrag(onCancel)
  useBackClose(onCancel)
  const box = useDialogFocus()
  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-end lg:items-center" onClick={onCancel} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
      <div
        ref={drag.sheetRef}
        className="w-full max-h-full overflow-y-auto bg-ink-soft rounded-t-3xl lg:rounded-3xl p-5 mx-auto max-w-lg lg:max-w-md"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)', transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="-mx-5 -mt-5 px-5 pt-4 pb-2 touch-none cursor-grab active:cursor-grabbing lg:hidden" {...drag.handleProps}>
          <div className="w-10 h-1 bg-ink-line rounded-full mx-auto" />
        </div>
        <h2 className="text-lg font-semibold text-center">{title}</h2>
        {message && <p className="text-sm text-ink-muted text-center mt-2 leading-relaxed whitespace-pre-line">{message}</p>}
        <div className="mt-5 space-y-2">
          <button
            onClick={onConfirm}
            className={`w-full rounded-xl py-3 font-medium text-white ${danger ? 'bg-accent-red' : 'bg-accent-blue'}`}
          >
            {confirmLabel}
          </button>
          <button onClick={onCancel} className="w-full rounded-xl py-3 font-medium text-ink-muted border border-ink-line">
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
