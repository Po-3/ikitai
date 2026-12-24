import { useState } from 'react'
import { finishLogin, sendLoginMail, signInWithPassword } from '../lib/sync'
import { showToast } from '../lib/toast'

const field = 'w-full rounded-xl bg-ink-card border border-ink-line px-3 py-2 text-base outline-none'
export const primary = 'w-full h-11 rounded-xl bg-accent-blue text-white font-medium disabled:opacity-60'
export const secondary = 'w-full h-11 rounded-xl border border-ink-line font-medium disabled:opacity-60'
const textLink = 'w-full min-h-11 text-sm text-accent-blue text-center'
const validEmail = (v: string) => /^\S+@\S+\.\S+$/.test(v.trim())

/** パスワードの入力欄。打ち間違いに気づけるように、表示に切り替えられる */
export function PasswordField({ label, value, onChange, autoComplete }: { label: string; value: string; onChange: (v: string) => void; autoComplete: 'current-password' | 'new-password' }) {
  const [show, setShow] = useState(false)
  return (
    <label className="block text-sm text-ink-muted">{label}
      <span className="mt-1 flex gap-2">
        <input type={show ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="off" autoCorrect="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} text-ink-text min-w-0`} />
        <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} className="shrink-0 px-3 rounded-xl border border-ink-line text-sm text-ink-text">{show ? '隠す' : '表示'}</button>
      </span>
    </label>
  )
}

/**
 * ログインの入力欄。設定の「同期」と、最初の画面（ほかの端末で使っているとき）で使う。
 * ふだんはメールアドレスとパスワード。はじめてのとき・忘れたときは、メールのリンクでログインする。
 * ログインできたあとの同期は lib/sync.ts が始める（ここでは何もしない）。
 */
export default function LoginForm() {
  const [mode, setMode] = useState<'password' | 'mail'>('password')
  const [email, setEmail] = useState('')
  const [password, setPass] = useState('')
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  const onPasswordLogin = async () => {
    if (!validEmail(email)) { showToast('メールアドレスを入れてください', 'error'); return }
    if (!password) { showToast('パスワードを入れてください', 'error'); return }
    setBusy(true)
    const err = await signInWithPassword(email, password)
    setBusy(false)
    if (err) { showToast(err, 'error'); return }
    setPass('')
    showToast('ログインしました。同期を始めます', 'success')
  }
  const onSend = async () => {
    if (!validEmail(email)) { showToast('メールアドレスを入れてください', 'error'); return }
    setBusy(true)
    const err = await sendLoginMail(email.trim())
    setBusy(false)
    if (err) { showToast(err, 'error'); return }
    setSent(true)
    showToast('ログイン用のメールを送りました', 'success')
  }
  const onFinish = async () => {
    if (!code.trim()) { showToast('メールのリンクを貼り付けてください', 'error'); return }
    setBusy(true)
    const err = await finishLogin(email, code)
    setBusy(false)
    if (err) { showToast(err, 'error'); return }
    setSent(false); setCode('')
    showToast('ログインしました。同期を始めます', 'success')
  }

  const emailField = (autoComplete: 'username' | 'email') => (
    <label className="block text-sm text-ink-muted">メールアドレス
      <input type="email" inputMode="email" autoComplete={autoComplete} autoCapitalize="off" autoCorrect="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={`${field} mt-1 text-ink-text`} />
    </label>
  )

  return mode === 'password' ? (
    <form className="px-4 py-3 space-y-2" data-working onSubmit={(e) => { e.preventDefault(); void onPasswordLogin() }}>
      {emailField('username')}
      <PasswordField label="パスワード" value={password} onChange={setPass} autoComplete="current-password" />
      <button type="submit" disabled={busy} className={primary}>ログイン</button>
      <button type="button" onClick={() => setMode('mail')} className={textLink}>はじめてのとき・パスワードを忘れたとき</button>
    </form>
  ) : (
    <div className="px-4 py-3 space-y-2" data-working>
      {emailField('email')}
      <button onClick={() => void onSend()} disabled={busy} className={primary}>
        {sent ? 'メールを送り直す' : 'ログイン用のメールを送る'}
      </button>
      {sent && (
        <>
          <label className="block text-sm text-ink-muted pt-1">メールのリンク
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ここに貼り付け" autoCapitalize="off" autoCorrect="off" className={`${field} mt-1 text-ink-text`} />
          </label>
          <button onClick={() => void onFinish()} disabled={busy} className={secondary}>ログイン</button>
        </>
      )}
      <p className="text-xs text-ink-muted leading-relaxed">届いたメールのリンクは、開かずに長押し（パソコンでは右クリック）でコピーして、貼り付けてください。開いたリンクは使えなくなります。メールは1時間に2通までしか送れません。</p>
      <button type="button" onClick={() => setMode('password')} className={textLink}>パスワードでログインする</button>
    </div>
  )
}
