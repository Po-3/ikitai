import { useSyncExternalStore } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { hasDraft } from './discard'

// アプリの更新。使っている最中に読み込み直すと、選択中のカードや入力中の内容が消えるため、次のどれかで切り替える。
//  1. 画面下の案内（UpdateBanner）の「更新する」を押したとき
//  2. しばらく離れて戻ってきたとき（作業の途中でなければ自動で）
//  3. アプリを閉じて開き直したとき（自動で）
// カードデータだけの更新も同じ仕組みで届くので、2 と 3 で済むことが多く、案内を毎回押す必要はない。
const AWAY_MS = 10 * 60 * 1000
let ready = false
let apply: ((reload?: boolean) => Promise<void>) | null = null
const listeners = new Set<() => void>()

/** 作業の途中か。重ねた画面・カードの選択中・入力欄に何か入っているとき */
const isBusy = (): boolean =>
  hasDraft() ||
  !!document.querySelector('[role="dialog"], [data-working]') ||
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]):not([type=file]), textarea')].some((e) => !e.readOnly && !!e.value)

export function initAppUpdate() {
  apply = registerSW({
    immediate: true,
    onNeedRefresh() { ready = true; listeners.forEach((f) => f()) },
    onRegisteredSW(_url, reg) {
      if (!reg) return
      const check = () => { void reg.update().catch(() => {}) }
      let hiddenAt = 0
      setInterval(check, 60 * 60 * 1000)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return }
        if (ready && hiddenAt && Date.now() - hiddenAt >= AWAY_MS && !isBusy()) { applyUpdate(); return }
        check()
      })
    },
  })
}
let switching = false
/** 新しい版に切り替えて、画面を読み直す */
export function applyUpdate() {
  // 部品にも読み直す処理はあるが、ダウンロードが終わった直後に切り替えたときは働かない。こちらでも、切り替わったら読み直す
  if (!switching && 'serviceWorker' in navigator) {
    switching = true
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  }
  void apply?.(true)
}
export const useUpdateReady = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => ready)

/** 設定の「更新を確認」。実際にサーバーへ問い合わせ、結果を正直に返す */
export async function checkForUpdate(): Promise<'new' | 'latest' | 'offline'> {
  if (!navigator.onLine) return 'offline'
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    if (!reg) return 'offline'
    await reg.update() // 通信できなければ例外になる
    // 見つかった直後は、まだダウンロードの途中。終わる前に切り替えを頼んでも何も起きないので、終わるまで待つ
    const next = reg.installing
    if (next) {
      await new Promise<void>((resolve) => {
        const done = () => { if (next.state !== 'installing') resolve() }
        next.addEventListener('statechange', done)
        done()
        window.setTimeout(resolve, 60_000)
      })
      // ダウンロードの途中で通信が切れた
      if (!reg.waiting) return 'offline'
    }
    return reg.waiting ? 'new' : 'latest'
  } catch { return 'offline' }
}
