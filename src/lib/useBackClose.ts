import { useEffect, useRef } from 'react'

/**
 * 重ねて表示する画面（シート・拡大画像・確認）を、端末の「戻る」で閉じられるようにする。
 *
 * Androidの戻るボタンや画面端のスワイプは、ブラウザの履歴を1つ戻すだけ。重ねた画面を履歴に
 * 積んでいないと、閉じるつもりの「戻る」で下の画面ごと前のページへ戻ってしまう（アプリが終了することもある）。
 * 開いたときに履歴を1件積み、「戻る」でその1件が外れたら閉じる。
 *
 * - ×ボタンや背景タップなど「戻る」以外で閉じたときは、積んだ1件をこちらで外す
 * - 重ねた画面の中から別のページへ進んだときは、積んだ1件が履歴に残る。あとで戻ってきてその1件に
 *   着いたら、何も表示するものが無いので、もう1つ自動で戻る（「戻る」が1回空振りしないように）
 * - 履歴の操作は非同期なので、外している最中に次の画面が開いたら、外し終わるのを待ってから積む
 *
 * - 閉じる処理が false を返したら（書きかけがあって確認を出したとき）、閉じずに1件を積み直す
 *
 * 履歴の状態には、ルーター（react-router）が使っている内容をそのまま引き継いだうえで印を足す。
 * 引き継がないと、ルーターが「何番目のページか」を見失う。
 */
// 重ねた画面を出したまま読み込み直すと、履歴には前の印が残っている（アプリの更新・下へ引いての読み込み直し・端末による復元）。
// 番号が重なると、「戻る」で閉じる相手を取り違えるので、残っている印は外し、番号はその続きから始める
let seq = 0
const active = new Map<number, () => void | boolean>() // 積んである画面の番号 → 閉じる処理
let busy = false // こちらで history.back() を呼んで、その完了（popstate）を待っている
const waiting: (() => void)[] = []

const markOf = (state: unknown): number =>
  state && typeof state === 'object' ? Number((state as { mhOverlay?: number }).mhOverlay) || 0 : 0

if (typeof window !== 'undefined') {
  const left = markOf(window.history.state)
  if (left) {
    seq = left
    const { mhOverlay: _, ...rest } = window.history.state as { mhOverlay?: number }
    try { window.history.replaceState(rest, '') } catch { /* 外せなくても動く */ }
  }
}

const ownBack = () => { busy = true; window.history.back() }
const flush = () => { while (!busy && waiting.length) waiting.shift()!() }

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (e) => {
    const cur = markOf(e.state)
    if (busy) {
      // こちらで外した分。着いた先も、もう開いていない画面の1件なら続けて外す
      busy = false
      if (cur && !active.has(cur)) ownBack()
      else flush()
      return
    }
    // 利用者の「戻る」: 着いた先より上に積んである画面のうち、いちばん上を閉じる
    const top = [...active.keys()].filter((id) => id > cur).sort((a, b) => b - a)[0]
    if (top != null) {
      const close = active.get(top)!
      active.delete(top)
      if (close() === false) {
        window.history.pushState({ ...(window.history.state ?? {}), mhOverlay: top }, '')
        active.set(top, close)
      }
      return
    }
    // もう開いていない画面の1件に着いた: 見せるものが無いので、もう1つ戻る
    if (cur && !active.has(cur)) ownBack()
  })
}

if (typeof window !== 'undefined') {
  // Esc キーでも閉じる（変換中の Esc は、入力の取り消しなので除く）。閉じ方は「戻る」と同じ道を通す
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || busy || !active.size) return
    e.preventDefault()
    window.history.back()
  })
}

export function useBackClose(onClose: () => void | boolean, enabled = true) {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!enabled) return
    const id = ++seq
    let cancelled = false
    const push = () => {
      if (cancelled) return
      try {
        window.history.pushState({ ...(window.history.state ?? {}), mhOverlay: id }, '')
        active.set(id, () => ref.current())
      } catch { /* 履歴に積めない環境では、従来どおり（戻るで閉じない） */ }
    }
    if (busy) waiting.push(push)
    else push()
    return () => {
      cancelled = true
      if (!active.has(id)) return // 「戻る」で閉じた（1件は外れ済み）か、積む前に閉じた
      active.delete(id)
      // 今いるのが自分の積んだ1件なら外す。別のページへ進んだあとなら残す（着いたときに自動で飛ばす）
      if (markOf(window.history.state) === id) ownBack()
    }
  }, [enabled])
}
