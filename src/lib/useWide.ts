import { useSyncExternalStore } from 'react'

// 画面の広さと、操作のしかた（マウスか指か）。
// 広い画面（パソコン・横向きのタブレット）では、一覧と地図を横に並べる。狭い画面（スマホ）では、下のタブで切り替える。
// 幅で決めるので、パソコンでもウィンドウを細くすればスマホと同じ配置になる。

const WIDE = '(min-width: 1024px)'
const mq = typeof window !== 'undefined' && 'matchMedia' in window ? window.matchMedia(WIDE) : null

export const isWide = (): boolean => !!mq?.matches
export const useIsWide = (): boolean =>
  useSyncExternalStore((l) => { mq?.addEventListener('change', l); return () => mq?.removeEventListener('change', l) }, isWide, () => false)

/** マウスで操作している（指ではない）。案内の言い回しを「長押し」「右クリック」で分けるために使う */
export const hasMouse: boolean =
  typeof window !== 'undefined' && 'matchMedia' in window && window.matchMedia('(hover: hover) and (pointer: fine)').matches
