import { useEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react'

// 下から開くシートを「下へスライドして閉じる」ための共通フック。
// - sheetRef をシートの要素に付けると、シートのどこからでも下へスライドして閉じられる。
//   中の一覧やメモが途中まで送られているときは、ふつうのスクロールにする（いちばん上にいるときだけ、シートが動く）
// - handleProps は上部のハンドルに展開する（こちらはマウスでも動かせる）
// - offset を、シートの translateY に反映する
const SHEET_CLOSE_DRAG_DISTANCE = 56
// ハンドル以外は、ほかの操作のついでに触れやすいので、少し長めに引いたときだけ閉じる
const BODY_CLOSE_DRAG_DISTANCE = 80
const SHEET_CLOSE_DRAG_VELOCITY = 0.45
// 速く払ったときも、これより短ければ「押しただけ」とみなす
const MIN_FLICK_DISTANCE = 24
// これより長く引いたら「縮める」ではなく「閉じる」（広げたシート用）
const FAR_DISTANCE = 220

/** onClose の far は、長く引いたとき true（広げたシートで、縮めるか閉じるかを分ける）。
 *  onExpand: ハンドルを上へドラッグした・押したとき（シートを広げる）。無ければ、下へ閉じるだけ */
export function useBottomSheetDrag(onClose: (far: boolean) => void, onExpand?: () => void) {
  const startY = useRef(0)
  const startAt = useRef(0)
  const offsetRef = useRef(0)
  const rawRef = useRef(0)
  const dragging = useRef(false)
  const touchedAt = useRef(0)
  const fromBody = useRef(false)
  const cleanupMouse = useRef<(() => void) | null>(null)
  const [offset, setOffset] = useState(0)

  const reset = () => {
    dragging.current = false
    offsetRef.current = 0
    setOffset(0)
  }

  const close = () => {
    const far = offsetRef.current >= FAR_DISTANCE
    reset()
    onClose(far)
  }

  const begin = (clientY: number, body = false) => {
    fromBody.current = body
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
    if (onExpand && !fromBody.current && (rawRef.current < -30 || (Math.abs(rawRef.current) < 4 && elapsed < 400))) {
      reset()
      onExpand()
      return
    }
    const enough = fromBody.current ? BODY_CLOSE_DRAG_DISTANCE : SHEET_CLOSE_DRAG_DISTANCE
    if (offsetRef.current >= enough || (velocity >= SHEET_CLOSE_DRAG_VELOCITY && offsetRef.current >= MIN_FLICK_DISTANCE)) {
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

  // シートのハンドル以外の部分。スクロールを止められるよう、React を通さず passive: false で受ける
  const [sheet, sheetRef] = useState<HTMLElement | null>(null)
  const act = useRef({ begin, move, finish, reset })
  act.current = { begin, move, finish, reset }
  useEffect(() => {
    if (!sheet) return
    // 'wait' は、下へ引くのか、ほかの操作なのかがまだ決まっていない
    let state: 'off' | 'wait' | 'drag' = 'off'
    let x0 = 0, y0 = 0, moved = 0, draggedAt = 0
    const onStart = (e: globalThis.TouchEvent) => {
      if (state === 'drag') act.current.reset()
      state = 'off'
      const t = e.target as Element | null
      if (e.touches.length !== 1 || !t?.closest) return
      // ハンドルは handleProps が受ける。文字の入力欄は、文字を選ぶ操作とぶつかるので動かさない
      if (t.closest('[data-handle], input, textarea, select')) return
      // キーボードに押し上げられて、シートの上端が画面の外にあるときは、隠れた所を見るための画面送りを優先する。
      // 押し上げた量は、iPhone では scrollY に、Android では pageTop だけに出るので、差を取ってそろえる
      const shift = (window.visualViewport?.pageTop ?? window.scrollY) - window.scrollY
      if (sheet.getBoundingClientRect().top < shift - 1) return
      // このシートの中から開いた、別の確認画面などに触れたときは動かさない
      if (t.closest('[data-drag-sheet], [role="dialog"]') !== sheet) return
      // 中の一覧やメモが途中まで送られていれば、上へ戻すスクロールにする
      for (let n: Element | null = t; n && n !== sheet.parentElement; n = n.parentElement) if (n.scrollTop > 0) return
      state = 'wait'
      x0 = e.touches[0].clientX
      y0 = e.touches[0].clientY
    }
    const onMove = (e: globalThis.TouchEvent) => {
      if (state === 'off') return
      if (e.touches.length !== 1) { if (state === 'drag') act.current.reset(); state = 'off'; return }
      const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0
      if (state === 'wait') {
        if (dx === 0 && dy === 0) return
        // 上や横へ動いた、または文字を選んでいるときは、ブラウザに任せる
        if (dy <= 0 || Math.abs(dx) > dy || !(window.getSelection()?.isCollapsed ?? true) || !e.cancelable) { state = 'off'; return }
        state = 'drag'
        moved = 0
        act.current.begin(y0, true)
      }
      // 最初の動きから止めておかないと、iPhone ではスクロールが始まってしまい、あとから止められない
      if (e.cancelable) e.preventDefault()
      moved = Math.max(moved, dy)
      act.current.move(e.touches[0].clientY)
    }
    const onEnd = () => {
      if (state === 'drag') { if (moved > 8) draggedAt = Date.now(); act.current.finish() }
      state = 'off'
    }
    const onCancel = () => { if (state === 'drag') act.current.reset(); state = 'off' }
    // ボタンやリンクの上から引いたとき、離した拍子に押したことにしない
    const onClick = (e: globalThis.MouseEvent) => {
      if (Date.now() - draggedAt < 400) { e.preventDefault(); e.stopPropagation() }
    }
    sheet.setAttribute('data-drag-sheet', '')
    sheet.addEventListener('touchstart', onStart, { passive: true })
    sheet.addEventListener('touchmove', onMove, { passive: false })
    sheet.addEventListener('touchend', onEnd)
    sheet.addEventListener('touchcancel', onCancel)
    sheet.addEventListener('click', onClick, true)
    return () => {
      sheet.removeEventListener('touchstart', onStart)
      sheet.removeEventListener('touchmove', onMove)
      sheet.removeEventListener('touchend', onEnd)
      sheet.removeEventListener('touchcancel', onCancel)
      sheet.removeEventListener('click', onClick, true)
    }
  }, [sheet])

  return {
    offset,
    sheetRef,
    handleProps: {
      'data-handle': '',
      onMouseDown,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  }
}
