import { useSyncExternalStore } from 'react'

// 外観（明るい／暗い）と文字の大きさ。index.html の先頭のスクリプトが、画面が出る前に同じ内容を当てている
// （ここだけで当てると、暗い画面の端末で一瞬白く光るため）。キー名を変えるときは両方を直す。
export type ThemePref = 'auto' | 'light' | 'dark'
export type TextSize = 'm' | 'l' | 'xl'
const THEME_KEY = 'ik-theme'
const TEXT_KEY = 'ik-text'
const listeners = new Set<() => void>()
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 保存できなくても、この起動中は効く */ } }

let theme: ThemePref = (() => { const v = read(THEME_KEY); return v === 'light' || v === 'dark' ? v : 'auto' })()
let text: TextSize = (() => { const v = read(TEXT_KEY); return v === 'l' || v === 'xl' ? v : 'm' })()
const mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined

export const isDark = (): boolean => theme === 'dark' || (theme === 'auto' && !!mq?.matches)

const apply = () => {
  const el = document.documentElement
  el.dataset.theme = isDark() ? 'dark' : 'light'
  if (text === 'm') delete el.dataset.text
  else el.dataset.text = text
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', isDark() ? '#101012' : '#f2f2f7')
  listeners.forEach((l) => l())
}
mq?.addEventListener?.('change', apply)

export const initTheme = apply
export const setTheme = (v: ThemePref) => { theme = v; write(THEME_KEY, v); apply() }
export const setTextSize = (v: TextSize) => { text = v; write(TEXT_KEY, v); apply() }
export const subscribeTheme = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
/** いま暗い画面か（端末の設定に合わせているときは、端末側の切り替えにも付いていく） */
export const useIsDark = () => useSyncExternalStore(subscribeTheme, isDark)
export const useThemePref = () => useSyncExternalStore(subscribeTheme, () => theme)
export const useTextSize = () => useSyncExternalStore(subscribeTheme, () => text)
