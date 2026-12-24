import { useEffect, useSyncExternalStore } from 'react'

// 書きかけの保護。編集・登録の途中で、背景・地図・タブ・「戻る」などに触れて閉じかけたら、
// 黙って捨てずに「書きかけを捨てますか？」と一度たずねる（components/DiscardDialog.tsx が出す）。

let dirty = false
let pending: (() => void) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** 書きかけがあるかを知らせる。画面が閉じたら自動で外れる */
export function useDirty(on: boolean) {
  useEffect(() => { dirty = on }, [on])
  useEffect(() => () => { dirty = false }, [])
}

/** 閉じる・別のものへ移る操作は、これを通す。書きかけがあれば止めて、たずねる（止めたときは false） */
export function leave(go: () => void): boolean {
  if (!dirty) { go(); return true }
  pending = go
  emit()
  return false
}

export const hasUnsaved = () => dirty
export const useDiscardAsk = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => pending)
export function answerDiscard(discard: boolean) {
  const go = pending
  pending = null
  if (discard) dirty = false
  emit()
  if (discard) go?.()
}
