export type ToastKind = 'success' | 'error' | 'info'
/** お知らせに付けるボタン（「元に戻す」など） */
export interface ToastAction { label: string; run: () => void }
export interface ToastItem { id: string; message: string; kind: ToastKind; action?: ToastAction }

type Listener = (toasts: ToastItem[]) => void

let toasts: ToastItem[] = []
const listeners = new Set<Listener>()
let seq = 0

const emit = () => listeners.forEach((l) => l(toasts))

/** 画面下部に一時表示されるお知らせを出す。読み終えられるよう、文の長さに合わせて 2.6〜9 秒出す（失敗は少し長め）。 */
export function showToast(message: string, kind: ToastKind = 'info', action?: ToastAction) {
  const id = `t${++seq}`
  toasts = [...toasts, { id, message, kind, action }]
  emit()
  window.setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }, action ? 9000 : Math.min(9000, Math.max(2600, 1400 + message.length * 90) + (kind === 'error' ? 1200 : 0)))
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  listener(toasts)
  return () => listeners.delete(listener)
}

/** 読み終えたお知らせを、押して先に消す */
export function dismissToast(id: string) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}
