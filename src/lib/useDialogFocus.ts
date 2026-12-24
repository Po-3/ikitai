import { useEffect, useRef } from 'react'

/**
 * 重ねて出す画面（確認・シート）を開いたら、操作の起点をその中へ移し、閉じたら元のボタンへ戻す。
 * これが無いと、読み上げやキーボードの操作が、後ろに隠れた画面のほうを動き続ける。
 */
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      const box = ref.current
      if (e.key !== 'Tab' || !box) return
      const items = [...box.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),textarea,select,[tabindex="0"]')].filter((x) => x.getClientRects().length)
      if (!items.length) { e.preventDefault(); return }
      const first = items[0], last = items[items.length - 1], cur = document.activeElement
      if (e.shiftKey && (cur === first || cur === box)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus() }
      else if (!box.contains(cur)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return ref
}
