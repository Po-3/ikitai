import { useEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react'

// 下から開くシートを「上部ハンドル付近を下へドラッグして閉じる」ための共通フック。
// handleProps をハンドル要素に展開し、offset を中身の translateY に反映する。
const SHEET_CLOSE_DRAG_DISTANCE = 56
const SHEET_CLOSE_DRAG_VELOCITY = 0.45

/** onExpand: ハンドルを上へドラッグした・押したとき（シートを広げる）。無ければ、下へ閉じるだけ */
export function useBottomSheetDrag(onClose: () => void, onExpand?: () => void) {
  const startY = useRef(0)
  const startAt = useRef(0)
  const offsetRef = useRef(0)
  const rawRef = useRef(0)
  const dragging = useRef(false)
  const touchedAt = useRef(0)
  const cleanupMouse = useRef<(() => void) | null>(null)
  const [offset, setOffset] = useState(0)

  const reset = () => {
    dragging.current = false
    offsetRef.current = 0
    setOffset(0)
  }

  const close = () => {
    reset()
    onClose()
  }

  const begin = (clientY: number) => {
    dragging.current = true
    startY.current = clientY
    startAt.current = performance.now()
    offsetRef.current = 0
    rawRef.current = 0
    setOffset(0)
  }

  const move = (clientY: number) => {
    if (!dragging.current) return
    rawRef.current = clientY - startY.current
    const next = Math.max(0, rawRef.current)
    offsetRef.current = next
    setOffset(next)
  }

  const finish = () => {
    if (!dragging.current) return
    dragging.current = false
    const elapsed = Math.max(1, performance.now() - startAt.current)
    const velocity = offsetRef.current / elapsed
    if (onExpand && (rawRef.current < -30 || (Math.abs(rawRef.current) < 4 && elapsed < 400))) {
      reset()
      onExpand()
      return
    }
    if (offsetRef.current >= SHEET_CLOSE_DRAG_DISTANCE || velocity >= SHEET_CLOSE_DRAG_VELOCITY) {
      close()
      return
    }
    reset()
  }

  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    // 指で触れた直後に届く、マウスのまねの合図は無視する（1回押したのに2回動くのを防ぐ）
    if (e.button !== 0 || Date.now() - touchedAt.current < 800) return
    e.preventDefault()
    cleanupMouse.current?.()
    begin(e.clientY)

    const onWindowMove = (event: globalThis.MouseEvent) => {
      move(event.clientY)
      if (offsetRef.current > 0) event.preventDefault()
    }
    const onWindowUp = () => {
      cleanupMouse.current?.()
      finish()
    }

    window.addEventListener('mousemove', onWindowMove, { passive: false })
    window.addEventListener('mouseup', onWindowUp)
    cleanupMouse.current = () => {
      window.removeEventListener('mousemove', onWindowMove)
      window.removeEventListener('mouseup', onWindowUp)
      cleanupMouse.current = null
    }
  }

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return
    begin(e.touches[0].clientY)
  }

  const onTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return
    move(e.touches[0].clientY)
    if (offsetRef.current > 0) e.preventDefault()
  }

  const onTouchEnd = () => { touchedAt.current = Date.now(); finish() }
  const onTouchCancel = () => reset()

  useEffect(() => () => cleanupMouse.current?.(), [])

  return {
    offset,
    handleProps: {
      onMouseDown,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  }
}
