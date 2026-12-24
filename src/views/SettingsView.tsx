import { useMemo, useRef, useState, type ReactNode } from 'react'
import ConfirmSheet from '../components/ConfirmSheet'
import ImportFlow from '../components/ImportFlow'
import LayerCheckSheet from '../components/LayerCheckSheet'
import DupCheckSheet from '../components/DupCheckSheet'
import { findDupGroups } from '../lib/dupCheck'
import Screen from '../components/Screen'
import SyncSection from '../components/SyncSection'
import { checkForUpdate, applyUpdate } from '../lib/appUpdate'
import { buildBackup, restoreBackup, saveTextFile, stamp } from '../lib/files'
import { exportKml } from '../lib/importKml'
import { findLayerMismatches } from '../lib/layerCheck'
import { fmtDate, today } from '../lib/memoParse'
import { getPlacesUsage, MONTHLY_STOP } from '../lib/placeSearch'
import { runPrefLookup, setPrefLookup, usePrefLookup } from '../lib/pref'
import { clearLocal, useSpots } from '../lib/store'
import { useSync } from '../lib/sync'
import { setTextSize, setTheme, useTextSize, useThemePref, type TextSize, type ThemePref } from '../lib/theme'
import { showToast } from '../lib/toast'

declare const __APP_VERSION__: string

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="px-4 text-xs font-semibold text-ink-muted mb-1.5">{title}</h2>
      <div className="bg-ink-soft border-y border-ink-line sm:border sm:rounded-2xl divide-y divide-ink-line overflow-hidden">{children}</div>
    </section>
  )
}

const row = 'w-full text-left px-4 py-3 min-h-12 flex items-center justify-between gap-3 active:bg-ink-card hover:bg-ink-card'
const note = 'px-4 py-2.5 text-xs text-ink-muted leading-relaxed'
const chevron = <span className="text-ink-muted" aria-hidden="true">›</span>

/** 項目の名前と、その下の短い説明 */
function Text({ title, sub, danger }: { title: string; sub?: ReactNode; danger?: boolean }) {
  return (
    <span className="min-w-0 flex-1">
      <span className={`block ${danger ? 'text-accent-red' : ''}`}>{title}</span>
      {sub && <span className="block mt-0.5 text-xs text-ink-muted leading-relaxed">{sub}</span>}
    </span>
  )
}

/** 見直しの項目。直すものがあれば数を目立たせて押せるように、無ければ「済み」とだけ出す */
function CheckRow({ title, sub, count, unit, onClick }: { title: string; sub: string; count: number; unit: string; onClick: () => void }) {
  if (!count) return <div className="px-4 py-3 min-h-12 flex items-center justify-between gap-3"><span>{title}</span><span className="text-sm text-accent-greenText">✓ ありません</span></div>
  return (
    <button className={row} onClick={onClick}>
      <Text title={title} sub={sub} />
      <span className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium bg-warn-bg text-warn-text border border-warn-line">{count.toLocaleString()}{unit}</span>
      {chevron}
    </button>
  )
}

/** 最後にマイマップ用のKMLを書き出した日（この端末で） */
const EXPORT_KEY = 'ik-last-export'
const lastExport = (): string => { try { return localStorage.getItem(EXPORT_KEY) ?? '' } catch { return '' } }

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="px-4 py-3 flex items-center justify-between gap-3">
      <span>{label}</span>
      <div role="group" aria-label={label} className="rounded-full bg-ink-card p-0.5 flex">
        {options.map((o) => (
          <button key={o.v} onClick={() => onChange(o.v)} aria-pressed={value === o.v} className={`px-3.5 h-10 rounded-full text-sm ${value === o.v ? 'bg-ink-soft shadow-sm font-medium' : 'text-ink-muted'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function SettingsView() {
  const spots = useSpots()
  const signedIn = !!useSync().email
  const pref = usePrefLookup()
  const theme = useThemePref()
  const text = useTextSize()
  const restoreInput = useRef<HTMLInputElement>(null)
  const [restoreText, setRestoreText] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const noPref = spots.filter((s) => !s.pref).length
  const fromApp = spots.filter((s) => s.origin === 'app').length
  const usage = getPlacesUsage()
  const [layerCheck, setLayerCheck] = useState(false)
  const mismatches = useMemo(() => findLayerMismatches(spots).length, [spots])
  const [dupCheck, setDupCheck] = useState(false)
  const [exported, setExported] = useState(lastExport)
  const dups = useMemo(() => findDupGroups(spots).length, [spots])

  // 書き出しに失敗したとき（空き容量が無いなど）、押しても何も起きないように見えないようにする
  const tell = (run: () => Promise<void>) => void run().catch(() => showToast('書き出せませんでした。もう一度お試しください', 'error'))
  const onExportKml = async () => {
    if (await saveTextFile(`行きたいところ_${stamp()}.kml`, await exportKml(), 'application/vnd.google-earth.kml+xml')) {
      const day = fmtDate(today())
      try { localStorage.setItem(EXPORT_KEY, day) } catch { /* 控えが残らないだけ */ }
      setExported(day)
      showToast('KMLを書き出しました', 'success')
    }
  }
  const onBackup = async () => {
    if (await saveTextFile(`ikitai-backup-${stamp()}.json`, await buildBackup(), 'application/json')) showToast('バックアップを書き出しました', 'success')
  }
  const onCheckUpdate = async () => {
    const r = await checkForUpdate()
    if (r === 'new') { showToast('新しい版がありました。切り替えます'); applyUpdate() }
    else showToast(r === 'latest' ? '最新の版です' : '確認できませんでした（通信できない状態です）', r === 'latest' ? 'success' : 'error')
  }

  return (
    <Screen>
      {/* relative は外さない: 中の見えない入力欄（sr-only は absolute）が枠の外へはみ出し、ページごと下へ送れて、何もない画面が出る */}
      <div className="relative h-full overflow-y-auto pb-8" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <h1 className="px-4 pt-4 text-2xl font-bold">設定</h1>
        <p className="px-4 mt-1 text-sm text-ink-muted">{spots.length.toLocaleString()}件を登録中{fromApp > 0 && `（うち、このアプリで登録 ${fromApp.toLocaleString()}件）`}</p>

        <Section title="同期（スマホとパソコンで同じ内容を見る）">
          <SyncSection />
        </Section>

        <Section title="見た目">
          <Segmented<ThemePref> label="画面の色" value={theme} onChange={setTheme} options={[{ v: 'auto', label: '自動' }, { v: 'light', label: '明るい' }, { v: 'dark', label: '暗い' }]} />
          <Segmented<TextSize> label="文字の大きさ" value={text} onChange={setTextSize} options={[{ v: 'm', label: '標準' }, { v: 'l', label: '大' }, { v: 'xl', label: '特大' }]} />
        </Section>

        <Section title="登録内容の見直し">
          <CheckRow title="同じスポット" count={dups} unit="組" onClick={() => setDupCheck(true)} sub="名前と場所（約100m以内）が同じもの。まとめるか残すかを1組ずつ選べます。" />
          <CheckRow title="レイヤと都道府県が合わないスポット" count={mismatches} unit="件" onClick={() => setLayerCheck(true)} sub="いつもと違う地方に入っているもの。移すかそのままかを1件ずつ選べます。" />
        </Section>

        <Section title="Googleマイマップ">
          <button className={`${row} disabled:opacity-50`} onClick={() => tell(onExportKml)} disabled={!spots.length}>
            <Text title="マイマップ用のKMLを書き出す" sub={`マイマップの「インポート」で、レイヤもピンの色も元の形に戻せます。${exported ? `前回 ${exported}` : ''}`} />{chevron}
          </button>
          <ImportFlow className={row}>
            <Text title="マイマップのKMLを読み込む" sub="増えた分と変わった分だけを取り込みます。アプリで書いたメモと、登録したスポットは消えません。" />{chevron}
          </ImportFlow>
        </Section>

        <Section title="バックアップ">
          <button className={`${row} disabled:opacity-50`} onClick={() => tell(onBackup)} disabled={!spots.length}>
            <Text title="バックアップを書き出す" sub="いまの内容を丸ごと、1つのファイルに控えます。" />{chevron}
          </button>
          <button className={row} onClick={() => restoreInput.current?.click()}>
            <Text title="バックアップから戻す" sub={signedIn ? 'いまの内容と置き換えます。ほかの端末の内容も同じように置き換わります。' : 'いまの内容と置き換えます。'} />{chevron}
          </button>
          <input ref={restoreInput} type="file" accept=".json,application/json" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setRestoreText) }} />
        </Section>

        <Section title="都道府県">
          <label className={`${row} cursor-pointer`}>
            <Text title="都道府県を自動で調べる" sub="緯度と経度だけを国土地理院へ送ります。名前とメモは送りません。" />
            <input type="checkbox" role="switch" className="peer sr-only" checked={pref.enabled} onChange={(e) => setPrefLookup(e.target.checked)} />
            <span className="shrink-0 w-[3.125rem] h-[1.875rem] rounded-full bg-ink-line p-0.5 transition-colors peer-checked:bg-accent-green peer-focus-visible:ring-2 peer-focus-visible:ring-accent-blue peer-checked:[&>span]:translate-x-5" aria-hidden="true">
              <span className="block w-[1.625rem] h-[1.625rem] rounded-full bg-white shadow transition-transform" />
            </span>
          </label>
          {(pref.running || noPref > 0) && (
            <p className={note} aria-live="polite">
              {pref.running ? `調べています… ${pref.done.toLocaleString()} / ${pref.total.toLocaleString()}件` : `まだ調べていないスポットが ${noPref.toLocaleString()}件あります。`}
            </p>
          )}
          {pref.enabled && !pref.running && noPref > 0 && (
            <button className={row} onClick={() => void runPrefLookup()}><span>いますぐ調べる</span>{chevron}</button>
          )}
        </Section>

        <Section title="このアプリ">
          <button className={row} onClick={() => void onCheckUpdate()}><span>更新を確認</span><span className="text-ink-muted text-sm">版 {__APP_VERSION__}</span></button>
          <p className={note}>地図と、検索で出る場所の候補には通信が必要です。リストとメモは圏外でも見られます。</p>
          <p className={note}>今月この端末で使った回数: 場所の候補 {usage.suggest.toLocaleString()}回・候補からの登録 {usage.details.toLocaleString()}回（どちらも月10,000回まで無料。{MONTHLY_STOP.toLocaleString()}回で自動的に止めます）</p>
        </Section>

        <Section title="データの消去">
          <button className={`${row} disabled:opacity-50`} onClick={() => setConfirmClear(true)} disabled={!spots.length}><Text danger title="この端末のスポットをすべて消す" /></button>
        </Section>
      </div>

      {layerCheck && <LayerCheckSheet onClose={() => setLayerCheck(false)} />}
      {dupCheck && <DupCheckSheet onClose={() => setDupCheck(false)} />}
      {restoreText != null && (
        <ConfirmSheet
          title="バックアップから戻しますか？"
          message={`いまこの端末にある ${spots.length.toLocaleString()}件を、バックアップの内容で置き換えます。いまの内容は消えます。${signedIn ? 'ログイン中なので、クラウドと、ほかの端末の内容も同じように置き換わります。' : ''}`}
          confirmLabel="置き換える"
          danger
          onCancel={() => setRestoreText(null)}
          onConfirm={() => {
            const t = restoreText
            setRestoreText(null)
            void restoreBackup(t).then((n) => showToast(`${n.toLocaleString()}件を戻しました`, 'success'), (e) => showToast(e instanceof Error ? e.message : '戻せませんでした', 'error'))
          }}
        />
      )}
      {confirmClear && (
        <ConfirmSheet
          title="すべて消しますか？"
          message={signedIn
            ? `この端末にある ${spots.length.toLocaleString()}件のスポットとメモを消します。クラウドに預けた分は消えないので、ログイン中は次の同期で戻ってきます。クラウドの分も消すには、「同期」の「クラウドのデータを消してログアウト」を使ってください。`
            : `この端末にある ${spots.length.toLocaleString()}件のスポットとメモをすべて消します。元に戻せません。先にバックアップを書き出しておくと安心です。`}
          confirmLabel="すべて消す"
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => { setConfirmClear(false); void clearLocal().then(() => showToast('すべて消しました')) }}
        />
      )}
    </Screen>
  )
}
