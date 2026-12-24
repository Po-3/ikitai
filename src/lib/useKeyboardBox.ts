import { useEffect, useState, type CSSProperties } from 'react'

/**
 * 文字入力の画面（キーボード）が出ている間、重ねた画面をその上に収めるための位置と高さ。
 * iPhone ではキーボードが出ても画面の高さが変わらず、下のボタンが隠れるため、実際に見えている範囲に合わせる。
 * キーボードが出ていなければ空（ふだんの配置のまま）
 */
export function useKeyboardBox(on = true): CSSProperties {
  const [box, setBox] = useState<CSSProperties>({})
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv || !on) return
    const fit = () => {
      // innerHeight は、iPhone がページを押し上げると一緒に縮むので使わない（2026-12-24 にシミュレーターで確認）
      const open = document.documentElement.clientHeight - vv.height > 120 && vv.scale < 1.05
      setBox((b) => (open
        ? (b.top === vv.offsetTop && b.height === vv.height ? b : { top: vv.offsetTop, height: vv.height, bottom: 'auto' })
        : (b.height == null ? b : {})))
    }
    fit()
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit) }
  }, [on])
  return box
}
