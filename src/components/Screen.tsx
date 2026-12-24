import type { ReactNode } from 'react'

/**
 * 画面コンテンツを中央寄せの最大幅カラムに収める枠。
 * PC等の広い画面で全幅に間延びするのを防ぐ（スマホ幅では従来どおりフル幅）。
 * マップや全画面ビューアなど全幅で見せたい画面には使わない。
 */
export default function Screen({ children }: { children: ReactNode }) {
  return <div className="h-full mx-auto max-w-lg lg:max-w-2xl">{children}</div>
}
