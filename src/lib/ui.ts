import { useSyncExternalStore } from 'react'

// 画面をまたいで使う選択の状態。選んでいるスポットと、「地図で見る」の合図。
let selected: string | null = null
let flyTick = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const sub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export const useSelected = () => useSyncExternalStore(sub, () => selected)
export const useFlyTick = () => useSyncExternalStore(sub, () => flyTick)
export const getSelected = () => selected
export function select(id: string | null) {
  if (selected === id) return
  selected = id
  emit()
}
// リストで見つからなかった言葉を、地図の検索で探し直す合図（地図の画面が開いたときに1回だけ受け取る）
let searchAsked = false
export const askSearchOnMap = () => { searchAsked = true }
export const takeSearchAsk = () => { const on = searchAsked; searchAsked = false; return on }
/** リストなどから「地図で見る」。選んだうえで、地図をその場所へ動かす */
export function showOnMap(id: string) {
  selected = id
  flyTick++
  emit()
}
