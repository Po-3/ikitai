import { importLibrary, setOptions } from '@googlemaps/js-api-loader'

// Googleマップの部品の読み込み。地図の表示と店名検索で同じキーを使う。
// キーは .env.local の VITE_GOOGLE_MAPS_API_KEY に書く（公開サイトでは誰でも見られる値になるので、
// Google Cloud 側で「このサイトのURLからだけ使える」制限と1日の上限を必ず付ける）。

const KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
export const hasGoogleKey = !!KEY

let configured = false
let authFailed = false
const authListeners = new Set<() => void>()

/** キーが無効・URLの制限に合わないなどの認証エラーを受け取る。戻り値で解除する */
export function onAuthFailure(fn: () => void): () => void {
  if (authFailed) fn()
  authListeners.add(fn)
  return () => { authListeners.delete(fn) }
}

function configure() {
  if (configured) return
  configured = true
  ;(window as Window & { gm_authFailure?: () => void }).gm_authFailure = () => {
    authFailed = true
    authListeners.forEach((fn) => fn())
  }
  setOptions({ key: KEY!, v: 'weekly', language: 'ja', region: 'JP' })
}

// 通信が不安定で部品の読み込みが終わらないときは、時間切れで「読み込めない」扱いにする
const LOAD_TIMEOUT = 12000
function load<T>(run: () => Promise<T>): Promise<T> {
  if (!KEY) return Promise.reject(new Error('no-key'))
  if (!navigator.onLine) return Promise.reject(new Error('offline'))
  configure()
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT)
    run().then(resolve, reject).finally(() => window.clearTimeout(timer))
  })
}

/** Googleマップの1日の上限が次に戻る時刻。アメリカ太平洋時間の午前0時（日本では、冬は17時・夏は16時） */
export function quotaResetAt(now = Date.now()): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now)
  const n = (type: string) => Number(p.find((x) => x.type === type)?.value ?? 0)
  return now - (now % 1000) + (86400 - n('hour') * 3600 - n('minute') * 60 - n('second')) * 1000
}

/** 「明日の17時ごろ」のように書く */
export function resetLabel(at: number): string {
  const d = new Date(at)
  return `${d.toDateString() === new Date().toDateString() ? '今日' : '明日'}の${d.getHours()}時ごろ`
}

export const loadMapsLib = () => load(() => importLibrary('maps'))
export const loadPlacesLib = () => load(() => importLibrary('places'))
