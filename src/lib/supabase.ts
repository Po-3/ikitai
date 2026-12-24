import { createClient } from '@supabase/supabase-js'

// クラウド同期の接続先。値は .env（VITE_ で始まるものだけがアプリに入る）。
// Publishable key は公開してよい値で、読み書きできる範囲は、サーバー側の決まり（自分の行だけ）で守る。
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

// メールのリンクをそのまま開いたとき、アドレスの「#」のうしろにログインの情報が付いて戻ってくる。
// このアプリは画面の切り替えにも「#」を使うので、画面を描く前にここで抜き取って、設定の画面へ送る。
let fromLink: { access_token: string; refresh_token: string } | null = null
let linkError = ''
if (url && key && typeof window !== 'undefined') {
  const h = new URLSearchParams(window.location.hash.replace(/^#\/?/, ''))
  const a = h.get('access_token'), r = h.get('refresh_token')
  if (a && r) fromLink = { access_token: a, refresh_token: r }
  else if (h.get('error_code') || h.get('error')) linkError = h.get('error_description') ?? h.get('error') ?? ''
  if (fromLink || linkError) history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/settings`)
}

// ログアウトの途中の印。ログインの期限が切れたまま圏外でログアウトすると、Supabase は期限を延ばそうとして30秒近く待ち、
// そのあとでログインの情報を消す。待っている間にアプリを閉じても、次に開いたときログイン中に戻らないよう、
// 印が残っていれば、クライアントが読む前にここで消す
const LEAVING_KEY = 'ik-signing-out'
export const markLeaving = (on: boolean) => {
  try { if (on) localStorage.setItem(LEAVING_KEY, '1'); else localStorage.removeItem(LEAVING_KEY) } catch { /* 印が残らないだけ */ }
}
if (url && typeof window !== 'undefined') {
  try {
    if (localStorage.getItem(LEAVING_KEY)) {
      localStorage.removeItem(`sb-${new URL(url).hostname.split('.')[0]}-auth-token`)
      localStorage.removeItem(LEAVING_KEY)
    }
  } catch { /* 保存場所が使えなければ、ログインの情報も無い */ }
}

/** Supabase のクライアント。未設定（.env が無い）なら null で、同期なしのまま全部の機能が動く */
export const supabase = url && key ? createClient(url, key, { auth: { detectSessionInUrl: false } }) : null
export const hasSupabase = !!supabase

/** メールのリンクから戻ってきたときのログインを完了する。エラーがあれば文言を返す */
export async function finishLinkLogin(): Promise<string> {
  if (linkError) { const e = linkError; linkError = ''; return e }
  if (!supabase || !fromLink) return ''
  const t = fromLink
  fromLink = null
  const { error } = await supabase.auth.setSession(t)
  return error?.message ?? ''
}
