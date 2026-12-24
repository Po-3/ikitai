import { useState } from 'react'
import { hasSupabase } from '../lib/supabase'
import { deleteCloudData, setPassword, signOut, syncNow, useSync } from '../lib/sync'
import { showToast } from '../lib/toast'
import ConfirmSheet from './ConfirmSheet'
import LoginForm, { PasswordField, primary, secondary } from './LoginForm'
import Spinner from './Spinner'

const row = 'w-full text-left px-4 py-3 min-h-12 flex items-center justify-between gap-3 active:bg-ink-card hover:bg-ink-card disabled:opacity-50'
const note = 'px-4 py-2.5 text-xs text-ink-muted leading-relaxed'

const fmtTime = (iso: string) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 設定画面の「同期」。ログインと、同期の状態 */
export default function SyncSection() {
  const sync = useSync()
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'' | 'out' | 'delete'>('')
  const [editPass, setEditPass] = useState(false)
  const [newPass, setNewPass] = useState('')

  if (!hasSupabase) {
    return <p className={note}>同期は、まだ設定されていません。スポットとメモは、この端末の中だけに保存されています。</p>
  }
  if (!sync.ready) return <p className={`${note} flex items-center gap-2`}><Spinner className="w-4 h-4" />確かめています…</p>

  const onSavePass = async () => {
    if (newPass.length < 8) { showToast('パスワードは8文字以上にしてください', 'error'); return }
    setBusy(true)
    const err = await setPassword(newPass)
    setBusy(false)
    if (err) { showToast(err, 'error'); return }
    setNewPass(''); setEditPass(false)
    showToast('パスワードを決めました', 'success')
  }

  if (!sync.email) {
    return (
      <>
        <LoginForm />
        <p className={note}>ログインすると、スポットとメモをクラウド（Supabase）に預けて、同じメールアドレスでログインしたほかの端末と自動で揃えます。ログインしなければ、この端末の中だけに保存されます。はじめてのときはメールでログインし、そのあと設定でパスワードを決めると、ほかの端末はパスワードで入れます。</p>
      </>
    )
  }

  const status = sync.running ? '同期しています…'
    : sync.error ? `同期できていません: ${sync.error}`
    : sync.okAt ? `最後の同期: ${fmtTime(sync.okAt)}${sync.pending ? `（まだ送っていない変更 ${sync.pending.toLocaleString()}件）` : ''}`
    : 'まだ同期していません'

  return (
    <>
      <div className="px-4 py-3">
        <div className="text-sm text-ink-muted">ログイン中</div>
        <div className="font-medium break-all">{sync.email}</div>
        <p className={`text-sm mt-1.5 flex items-center gap-2 ${sync.error && !sync.running ? 'text-accent-red' : 'text-ink-muted'}`} aria-live="polite">
          {sync.running && <Spinner className="w-4 h-4" />}{status}
        </p>
      </div>
      <button className={row} onClick={() => void syncNow().then((ok) => { if (ok) showToast('同期しました', 'success') })} disabled={sync.running}><span>いますぐ同期</span><span className="text-ink-muted">›</span></button>
      <button className={row} onClick={() => { setEditPass((v) => !v); setNewPass('') }} aria-expanded={editPass}>
        <span>{sync.hasPassword ? 'パスワードを変える' : 'パスワードを決める'}</span>
        <span className="text-ink-muted text-sm">{sync.hasPassword ? '設定済み ›' : '未設定 ›'}</span>
      </button>
      {editPass && (
        <form className="px-4 pb-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void onSavePass() }}>
          <input type="email" autoComplete="username" value={sync.email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
          <PasswordField label="新しいパスワード（8文字以上）" value={newPass} onChange={setNewPass} autoComplete="new-password" />
          <div className="flex gap-2">
            <button type="button" onClick={() => { setEditPass(false); setNewPass('') }} className={secondary}>やめる</button>
            <button type="submit" disabled={busy} className={primary}>保存</button>
          </div>
          <p className="text-xs text-ink-muted leading-relaxed">ほかの端末では、メールアドレスとこのパスワードでログインできます。忘れたときは、メールでログインして決め直せます。</p>
        </form>
      )}
      <button className={row} onClick={() => setConfirm('out')}><span>ログアウト</span><span className="text-ink-muted">›</span></button>
      <button className={`${row} text-accent-red`} onClick={() => setConfirm('delete')}>クラウドのデータを消してログアウト</button>
      <p className={note}>スポットを変えると、数秒後に自動で送ります。ほかの端末での変更は、アプリを開いたとき・ほかのアプリから戻ったときに取り込みます。同じスポットを2つの端末で変えたときは、あとから変えたほうが残ります。</p>
      {confirm === 'out' && (
        <ConfirmSheet
          title="ログアウトしますか？"
          message="この端末だけログアウトします。スポットとメモは残ります。ログアウト中の変更は、次にログインしたときに同期されます。"
          confirmLabel="ログアウト"
          onCancel={() => setConfirm('')}
          onConfirm={() => { setConfirm(''); void signOut().then(() => showToast('ログアウトしました')) }}
        />
      )}
      {confirm === 'delete' && (
        <ConfirmSheet
          title="クラウドのデータを消しますか？"
          message="クラウドに預けたスポットとメモをすべて消して、ログアウトします。元に戻せません。この端末の中のスポットとメモは残りますが、ほかの端末には、それぞれの中身が残ったままになります。"
          confirmLabel="消してログアウト"
          danger
          onCancel={() => setConfirm('')}
          onConfirm={() => { setConfirm(''); void deleteCloudData().then((err) => showToast(err || 'クラウドのデータを消しました', err ? 'error' : 'success')) }}
        />
      )}
    </>
  )
}
