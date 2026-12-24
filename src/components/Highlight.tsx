import type { ReactNode } from 'react'
import { findMatches } from '../lib/filters'

/** 検索の言葉に当たったところへ色を付ける */
export default function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  const hits = findMatches(text, tokens)
  if (!hits.length) return <>{text}</>
  const out: ReactNode[] = []
  let at = 0
  hits.forEach(([a, b], i) => {
    out.push(text.slice(at, a), <mark key={i} className="rounded-sm bg-spot/20 text-ink-text font-medium">{text.slice(a, b)}</mark>)
    at = b
  })
  out.push(text.slice(at))
  return <>{out}</>
}

/** 当たったところが長い文の奥にあるとき、そこが見えるように手前を省く */
export function snippet(text: string, tokens: string[]): string {
  const first = findMatches(text, tokens)[0]
  return first && first[0] > 36 ? `…${text.slice(first[0] - 12)}` : text
}
