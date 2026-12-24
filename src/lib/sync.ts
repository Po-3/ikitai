import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { db, getMeta, setMeta, type OutboxItem } from './db'
import { applyRemote, clearCount, onLocalChange } from './store'
import { finishLinkLogin, markLeaving, supabase } from './supabase'
import { mergeFirst, mergePull, type RemoteRow } from './syncMerge'
import { showToast } from './toast'

// クラウド同期。ログインしている間だけ、スポットとメモをクラウドに預けて、ほかの端末と揃える。
// - 端末の中の保存（IndexedDB）が元で、通信できないときもそのまま使える。変えた分は控えておき、つながったら送る。
// - 取り込みは「前回のあとにクラウドで変わった行」だけ。初めてつなぐ端末だけ、全部を受け取って突き合わせる。
// - どちらを残すかの判定は lib/syncMerge.ts。

// ---------- 画面に見せる状態 ----------

export interface SyncState {
  /** ログイン中のメールアドレス。ログインしていなければ空 */
  email: string
  /** パスワードを決めてあるか（利用者の情報に付けた印。画面の出し分けだけに使う） */
  hasPassword: boolean
  /** ログイン状態を確かめ終えたか */
  ready: boolean
  running: boolean
  /** 最後に同期できた時刻（ISO）。まだ無ければ空 */
  okAt: string
  /** 直近の同期が失敗していれば、その理由 */
  error: string
  /** まだクラウドへ送っていない変更の数 */
  pending: number
  /** 利用者が変えた内容を、いま送っている途中か（画面に「同期しています」を出す） */
  sending: boolean
}
let state: SyncState = { email: '', hasPassword: false, ready: !supabase, running: false, okAt: '', error: '', pending: 0, sending: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<SyncState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()) }
export const useSync = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => state)

let uid = ''

// ログインしている人の控え。圏外で開いたとき、ログインの期限を延ばせないだけで「ログアウトした」ように見えないようにする
const ACCOUNT_KEY = 'ik-account'
type Account = Pick<SyncState, 'email' | 'hasPassword'>
const savedAccount = (): Account | null => {
  try {
    const a = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null
    return a && typeof a.email === 'string' && a.email ? { email: a.email, hasPassword: a.hasPassword === true } : null
  } catch { return null }
}
const keepAccount = (a: Account | null) => {
  try { if (a) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)); else localStorage.removeItem(ACCOUNT_KEY) } catch { /* 控えが残らないだけ */ }
}

// ---------- ログイン ----------

/** Supabase の認証エラーを、原因と次の操作が分かる言葉にする */
const authErrorText = (e: { message: string; code?: string }): string => {
  const c = e.code ?? ''
  if (c === 'invalid_credentials' || /invalid login credentials/i.test(e.message)) {
    return 'メールアドレスかパスワードが違います。パスワードをまだ決めていないとき・忘れたときは、メールでログインしてください'
  }
  if (c === 'weak_password') return 'このパスワードは使えません。8文字以上で、推測されにくいものにしてください'
  if (c === 'same_password') return 'いまと同じパスワードです'
  if (c === 'reauthentication_needed') return 'ログインしてから時間がたっています。いったんログアウトし、メールでログインし直してから決めてください'
  if (c === 'email_address_invalid' || c === 'validation_failed') return 'メールアドレスの形が正しくありません'
  if (c === 'otp_expired' || /expired|invalid/i.test(e.message)) {
    return 'このリンクは期限切れか、すでに使用済みです。メールを送り直して、届いたリンクを開かずにコピーして貼り付けてください'
  }
  if (c === 'over_email_send_rate_limit' || /rate limit/i.test(e.message)) return 'メールは1時間に2通までしか送れません。時間をおくか、パスワードでログインしてください'
  if (/failed to fetch|network|load failed/i.test(e.message)) return '通信できませんでした。電波のある場所でもう一度お試しください'
  return e.message
}

/** ログイン用のメールを送る */
export async function sendLoginMail(email: string): Promise<string> {
  if (!supabase) return 'クラウド同期は、まだ設定されていません'
  await leaving
  const { error } = await supabase.auth.signInWithOtp({
    email,
    // リンクをそのまま開いたときに戻ってくる先（このアプリを開いているアドレス）
    options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` },
  })
  return error ? authErrorText(error) : ''
}

/** メールアドレスとパスワードでログインする（パスワードは、メールでログインしたあとに設定で決める） */
export async function signInWithPassword(email: string, password: string): Promise<string> {
  if (!supabase) return 'クラウド同期は、まだ設定されていません'
  await leaving
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
  return error ? authErrorText(error) : ''
}

/** ログイン中の利用者のパスワードを決める（変える）。決めたことの印も付ける */
export async function setPassword(password: string): Promise<string> {
  if (!supabase) return 'クラウド同期は、まだ設定されていません'
  const { error } = await supabase.auth.updateUser({ password, data: { has_password: true } })
  if (error) return authErrorText(error)
  set({ hasPassword: true })
  return ''
}

/**
 * メールのリンク（貼り付け）で、ログインを完了する。
 * （コードでも完了できるが、Supabase 標準のメールにはコードが載らないので、画面では案内していない）
 * ホーム画面に追加したアプリは、ブラウザとは保存場所が別々なので、メールのリンクをそのまま開くと
 * ブラウザのほうがログインしてしまう。アプリの中で完了できるように、貼り付けを受け付ける。
 */
export async function finishLogin(email: string, input: string): Promise<string> {
  if (!supabase) return 'クラウド同期は、まだ設定されていません'
  await leaving
  const text = input.trim()
  if (/^https?:\/\//i.test(text)) {
    try {
      let u = new URL(text)
      // メールアプリが間にはさむ追跡用のリンク（google.com/url?q=... など）は、中の本当のアドレスを取り出す
      const wrapped = u.searchParams.get('q') ?? u.searchParams.get('url')
      if (wrapped && /^https?:\/\//i.test(wrapped)) u = new URL(wrapped)
      const hash = new URLSearchParams(u.hash.replace(/^#/, ''))
      const th = u.searchParams.get('token') ?? u.searchParams.get('token_hash') ?? hash.get('token_hash')
      if (!th) return 'リンクにログインの情報が見つかりません。リンク全体をコピーしてください'
      const linkType = u.searchParams.get('type') ?? hash.get('type')
      const types = (linkType ? [linkType] : ['magiclink', 'email']) as ('magiclink' | 'email' | 'signup')[]
      let last = ''
      for (const t of types) {
        const { error } = await supabase.auth.verifyOtp({ token_hash: th, type: t })
        if (!error) return ''
        last = authErrorText(error)
      }
      return last
    } catch {
      return 'リンクの形が正しくありません'
    }
  }
  if (!/^\d{6,10}$/.test(text)) return 'メールのリンク全体をコピーして、貼り付けてください'
  if (!email.trim()) return 'メールアドレスを入れてください'
  const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: text, type: 'email' })
  return error ? authErrorText(error) : ''
}

/** この端末だけログアウトする（ほかの端末はログインしたまま）。端末の中のスポットはそのまま残る。圏外でもできる */
export async function signOut() {
  // 圏外だと、ログインの情報が消えるまで30秒近くかかることがある。画面は待たずに切り替え、残りは裏で済ませる。
  // 途中で閉じても、印（markLeaving）があるので、次に開いたときに消える
  markLeaving(true)
  signedOut()
  if (!supabase) return
  leaving = supabase.auth.signOut({ scope: 'local' }).then(() => {}, () => {}).then(() => { leaving = null; markLeaving(false) })
}
/** 裏で進めているログアウト。済むまでは、次のログインを始めない（あとから消されないように） */
let leaving: Promise<void> | null = null

/** ログアウトした状態にする */
function signedOut() {
  uid = ''
  window.clearTimeout(retryTimer)
  keepAccount(null)
  set({ email: '', hasPassword: false, okAt: '', error: '', sending: false })
}

/** いまの同期が終わるのを待つ（長くて10秒） */
async function idle() {
  for (let i = 0; i < 100 && state.running; i++) await new Promise((r) => setTimeout(r, 100))
}

/** クラウドに預けた自分のデータをすべて消して、ログアウトする。端末の中のスポットはそのまま残る */
export async function deleteCloudData(): Promise<string> {
  if (!supabase || !uid) return state.email ? '通信できませんでした。電波のある場所でもう一度お試しください' : 'ログインしていません'
  // 消したあとに、送りかけの変更が届いて残らないようにする
  window.clearTimeout(timer)
  timer = 0
  await idle()
  for (const table of ['ikitai_spots', 'ikitai_meta']) {
    const { error } = await supabase.from(table).delete().eq('user_id', uid)
    if (error) return syncErrorText(error)
  }
  // この端末は、まだどこともつながっていない状態に戻す（次にログインしたら、全部を送り直す）
  await db.transaction('rw', db.outbox, db.meta, async () => { await db.outbox.clear(); await db.meta.bulkDelete(['syncCursor', 'syncUser']) })
  await supabase.auth.signOut()
  // 通信が切れて、ほかの端末のログアウトまで届かなくても、この端末は必ずログアウトする
  await signOut()
  return ''
}

// ---------- クラウドとの読み書き ----------

const syncErrorText = (e: unknown): string => {
  const m = e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === 'string' ? (e as { message: string }).message : String(e)
  const code = (e as { code?: string })?.code ?? ''
  if (/failed to fetch|network|load failed/i.test(m)) return '通信できませんでした。つながったら、自動でやり直します'
  if (code === '42P01' || code === 'PGRST205' || /ikitai_(spots|meta).*(does not exist|not find)|not find.*ikitai_/i.test(m)) return 'クラウド側の表がまだ作られていません（supabase/ikitai_sync.sql の実行が必要です）'
  if (code === '42501' || /permission denied|row-level security/i.test(m)) return 'クラウド側で、読み書きが許可されていません'
  return m
}

interface Row { spot_id: string; removed: boolean; edited_at: number | string; data: Spot | null; updated_at: string }

/** 中身が壊れている行は取り込まない（名前と位置が無いものは、地図にもKMLにも出せない） */
const toRemote = (r: Row): RemoteRow | null => {
  const editedAt = Number(r.edited_at)
  if (!Number.isFinite(editedAt)) return null
  if (r.removed || !r.data) return { id: r.spot_id, removed: true, editedAt, data: null }
  const d = r.data
  if (typeof d.name !== 'string' || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return null
  return { id: r.spot_id, removed: false, editedAt, data: { ...d, id: r.spot_id, updatedAt: editedAt } }
}

/**
 * since より後にクラウドへ書かれた行を、最後まで読む。
 * 1回に返ってくる行数にはサーバー側の上限があり、超えた分は黙って欠ける。上限の値には頼らず、新しい行が出なくなるまで続きを読む。
 * 続きは「何行目から」ではなく「どの時刻から」で頼む。読んでいる途中で別の端末が書き換えると、その行がうしろへ移って
 * 行の番号がずれ、間の行を読み飛ばしてしまうため（境目の行は二度受け取るので、新しいほうだけを残す）
 */
async function pullRows(since: string | undefined): Promise<Row[]> {
  const out = new Map<string, Row>()
  let from = since
  // same は、同じ時刻の行が1回分より多いときのための送り
  for (let same = 0; ;) {
    let q = supabase!.from('ikitai_spots').select('spot_id, removed, edited_at, data, updated_at').eq('user_id', uid)
    if (from) q = q.gte('updated_at', from)
    const { data, error } = await q.order('updated_at').order('spot_id').range(same, same + 999)
    if (error) throw error
    const page = (data ?? []) as Row[]
    let fresh = 0
    for (const r of page) {
      if (out.get(r.spot_id)?.updated_at !== r.updated_at) fresh++
      out.set(r.spot_id, r)
    }
    if (!fresh) return [...out.values()]
    const last = page[page.length - 1].updated_at
    if (last === from) same += page.length
    else { from = last; same = 0 }
  }
}

const CHUNK = 400
async function pushRows(items: OutboxItem[]) {
  type Out = { user_id: string; spot_id: string; removed: boolean; edited_at: number; data: Spot | null }
  // 画面の一覧ではなく、保存してある内容を送る（同時に開いている別の画面で変えたものは、一覧にまだ無いことがある）
  const saved = await db.spots.bulkGet(items.map((it) => it.id))
  const rows = items.flatMap((it, i): Out[] => {
    const s = saved[i]
    if (it.removed) return [{ user_id: uid, spot_id: it.id, removed: true, edited_at: it.at, data: null }]
    return !s ? [] : [{ user_id: uid, spot_id: s.id, removed: false, edited_at: s.updatedAt, data: s }]
  })
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase!.from('ikitai_spots').upsert(rows.slice(i, i + CHUNK), { onConflict: 'user_id,spot_id' })
    if (error) throw error
  }
}

// マイマップへ戻すKMLに必要な控え（地図の名前・ピンの見た目の定義）。変えた時刻は `at:<名前>` に控える
const META_KEYS = ['kmlStyles', 'docName']
/** 同期する控えを書く（KMLを読み込んだとき・バックアップから戻したとき） */
export async function setSyncedMeta(key: string, value: string) {
  await setMeta(key, value)
  await setMeta(`at:${key}`, String(Date.now()))
}

async function syncMeta() {
  const { data, error } = await supabase!.from('ikitai_meta').select('key, edited_at').eq('user_id', uid)
  if (error) throw error
  const remote = new Map((data ?? []).map((r) => [r.key as string, Number(r.edited_at)]))
  for (const key of META_KEYS) {
    const value = await getMeta(key)
    // 変えた時刻の控えが無いもの（同期を入れる前に読み込んだもの）は、いちばん古い扱いにする
    const at = Number(await getMeta(`at:${key}`)) || (value != null ? 1 : 0)
    const rAt = remote.get(key) ?? 0
    if (rAt > at) {
      const { data: one, error: e } = await supabase!.from('ikitai_meta').select('value').eq('user_id', uid).eq('key', key).maybeSingle()
      if (e) throw e
      if (one?.value != null) { await setMeta(key, one.value as string); await setMeta(`at:${key}`, String(rAt)) }
    } else if (value != null && at > rAt) {
      const { error: e } = await supabase!.from('ikitai_meta').upsert({ user_id: uid, key, value, edited_at: at }, { onConflict: 'user_id,key' })
      if (e) throw e
    }
  }
}

// ---------- 同期 ----------

// 取り込みの続きの位置は、サーバーに書かれた時刻。少し手前から読み直す
// （別の端末の書き込みが、こちらの読み込みとほぼ同時だったときに、取りこぼさないように。同じ行を二度受け取っても結果は変わらない）
const OVERLAP_MS = 30_000

async function runOnce() {
  const round = clearCount()
  const first = (await getMeta('syncUser')) !== uid
  const since = first ? undefined : await getMeta('syncCursor')
  const rows = await pullRows(since)
  const remote = rows.map(toRemote).filter((r): r is RemoteRow => !!r)

  // 受け取っている間に端末の中身が消されたら、その前提で決めたことは使わない（次の回に、最初から受け取り直す）
  if (clearCount() !== round) { again = true; return }
  await applyRemote((local, outbox) => (first
    ? mergeFirst(local, outbox, remote)
    : mergePull(new Map(local.map((s) => [s.id, s])), outbox, remote)))

  // 送る。送っている間にまた変えたもの（控えの時刻が変わったもの）は、次の回に送る
  const items = await db.outbox.toArray()
  if (items.length) {
    await pushRows(items)
    await db.transaction('rw', db.outbox, async () => {
      for (const it of items) {
        const cur = await db.outbox.get(it.id)
        if (cur && cur.at === it.at && cur.removed === it.removed) await db.outbox.delete(it.id)
      }
    })
  }
  await syncMeta()

  if (clearCount() !== round) { again = true; return }
  if (rows.length) {
    const last = rows.reduce((mx, r) => Math.max(mx, Date.parse(r.updated_at)), 0)
    if (last) await setMeta('syncCursor', new Date(last - OVERLAP_MS).toISOString())
  }
  if (first) await setMeta('syncUser', uid)
}

let again = false
let lastAt = 0
/** いますぐ同期する。走っている最中に呼ばれたら、終わったあとにもう一度だけ走らせる */
export async function syncNow(): Promise<boolean> {
  if (!supabase) return false
  window.clearTimeout(retryTimer)
  if (!uid && !(await resume())) {
    // ログインの部品は、期限を延ばせなかったあと1分ほど同じ失敗を返す。つながってから長く待たせないよう、間は30秒までにする
    tries = Math.min(tries, 1)
    if (state.email && navigator.onLine !== false) retryLater()
    return false
  }
  if (state.running) { again = true; return false }
  // 圏外と分かっているときは、試さずにすぐ知らせる（通信の部品が何度か試し直すので、待つと数秒かかる）。
  // つながったときの合図（online）で、送り直す
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    set({ error: '圏外です。つながったら同期します', sending: false, pending: await db.outbox.count() })
    return false
  }
  set({ running: true })
  let ok = false, retry = false
  try {
    do { again = false; await runOnce() } while (again)
    ok = true
    lastAt = Date.now()
    tries = 0
    set({ okAt: new Date().toISOString(), error: '' })
  } catch (e) {
    set({ error: uid ? syncErrorText(e) : '' })
    retry = !!uid
  } finally {
    // 送るのを待っている変更が残っていれば、「同期しています」は出したままにする
    set({ running: false, sending: timer !== 0 && state.sending, pending: await db.outbox.count() })
  }
  if (retry) retryLater()
  return ok
}

let retryTimer = 0
let tries = 0
/** 失敗したら、間をあけてやり直す（10秒・30秒・1分半・5分、そのあとは5分ごと）。画面を見ていない間は、戻ったときに任せる */
function retryLater() {
  window.clearTimeout(retryTimer)
  const wait = [10, 30, 90, 300][Math.min(tries++, 3)] * 1000
  retryTimer = window.setTimeout(() => { if (document.visibilityState === 'visible') void syncNow() }, wait)
}

/** ログインの期限を延ばせないまま開いた（圏外など）あと、つながっていれば、ログインの続きを取り戻す */
async function resume(): Promise<boolean> {
  if (!supabase || !state.email) return false
  const offline = navigator.onLine === false
  const { data } = offline ? { data: { session: null } } : await supabase.auth.getSession()
  if (data.session) { uid = data.session.user.id; return true }
  // 待っている間にログアウトになっていたら、何も出さない
  if (state.email) set({ error: offline ? '圏外です。つながったら同期します' : '通信できませんでした。つながったら、自動でやり直します', sending: false, pending: await db.outbox.count() })
  return false
}

let timer = 0
/** この端末で変えたあと、少し待ってから送る（続けて打った変更を1回にまとめる） */
function schedule(quiet = false) {
  void db.outbox.count().then((n) => set({ pending: n }))
  if (!uid) return
  // 前の失敗で待ち時間が延びていても、新しく変えたら、短い間隔からやり直す
  if (!quiet) { tries = 0; set({ sending: true }) }
  window.clearTimeout(timer)
  // 送り終わる前にアプリを閉じられにくいよう、待ちは短くする（続けて起きた書き換えは、1回にまとまる）
  timer = window.setTimeout(() => { timer = 0; void syncNow() }, 600)
}
/** 送るのを待っている変更があれば、待たずにいま送る（アプリを離れる直前に呼ぶ） */
function flush() {
  if (!uid || !timer) return
  window.clearTimeout(timer)
  timer = 0
  void syncNow()
}
/** この端末を使い始めたときの同期（ついさっき同期したばかりなら省く） */
function onReturn() {
  if (state.email && Date.now() - lastAt > 15_000) void syncNow()
}

let started = false
/** アプリを開いたときに1回だけ呼ぶ。ログイン状態を見張り、ログイン中は同期する */
export async function initSync() {
  if (!supabase || started) return
  started = true
  onLocalChange(schedule)
  // 前にログインしていた人が分かっていれば、確かめ終わるのを待たずに見せる
  const known = savedAccount()
  if (known) set({ ...known, ready: true, pending: await db.outbox.count() })
  const linkError = await finishLinkLogin()
  // ログインしていないときの設定画面には失敗の理由を出す場所が無いので、お知らせで出す
  if (linkError) showToast(authErrorText({ message: linkError }), 'error')
  const login = (user: { id: string; email?: string; user_metadata?: Record<string, unknown> }) => {
    uid = user.id
    const a = { email: user.email ?? '', hasPassword: user.user_metadata?.has_password === true }
    keepAccount(a)
    set({ ...a, ready: true })
  }
  const { data, error } = await supabase.auth.getSession()
  if (data.session) login(data.session.user)
  // 通信できずに期限を延ばせないだけなら、ログインしたままにする（ログインの情報は端末に残っている）
  else if (error && isAuthRetryableFetchError(error) && known) set({ error: '通信できませんでした。つながったら、自動でやり直します' })
  else signedOut()
  set({ ready: true, pending: await db.outbox.count() })
  if (uid) void syncNow()
  else if (state.email) retryLater()
  supabase.auth.onAuthStateChange((event, session) => {
    if (!session) {
      // ログアウトの知らせのときだけ外す。圏外で期限を延ばせなかっただけの「ログインなし」では外さない
      if (event === 'SIGNED_OUT') signedOut()
      return
    }
    // ログアウトの途中で電波が戻ると、期限を延ばせた知らせが先に届く。それでログイン中に戻さない
    if (leaving) return
    const next = session.user.id
    const changed = next !== uid
    login(session.user)
    // 見張りを始めた直後の1回（いまの状態の通知）では同期しない（上で始めた同期と二重になる）
    if (event === 'INITIAL_SESSION' || !changed) return
    // ログインの処理の中から続けて通信すると待ち合わせで止まることがあるので、いったん抜けてから同期する
    window.setTimeout(() => void syncNow(), 0)
  })
  // 使う端末は、その時々で1台という前提。使い始めに取り込み、離れるときに送り切れば、端末どうしが揃う。
  // - 使い始め: アプリを開いたとき（上）・ほかのアプリやタブから戻ったとき・パソコンでウィンドウを選び直したとき
  // - 離れるとき: 変えた直後（数秒の待ちの間）に閉じても、待たずに送り始める
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onReturn()
    else flush()
  })
  window.addEventListener('focus', onReturn)
  window.addEventListener('pagehide', flush)
  // 圏外から戻ったら、送れなかった変更を送り直す
  window.addEventListener('online', () => { if (state.email) void syncNow() })
}
