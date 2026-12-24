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

export const loadMapsLib = () => load(() => importLibrary('maps'))
export const loadPlacesLib = () => load(() => importLibrary('places'))
