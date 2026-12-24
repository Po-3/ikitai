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

const row = 'w-full text-left px-4 py-3 min-h-12 flex items-center justify-between gap-3 active:bg-ink-card disabled:opacity-50'
const note = 'px-4 py-2.5 text-xs text-ink-muted leading-relaxed'

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="px-4 py-3 flex items-center justify-between gap-3">
      <span>{label}</span>
      <div role="group" aria-label={label} className="rounded-full bg-ink-card p-0.5 flex">
        {options.map((o) => (
          <button key={o.v} onClick={() => onChange(o.v)} aria-pressed={value === o.v} className={`px-3 h-8 rounded-full text-sm ${value === o.v ? 'bg-ink-soft shadow-sm font-medium' : 'text-ink-muted'}`}>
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
  const dups = useMemo(() => findDupGroups(spots).length, [spots])

  const onExportKml = async () => {
    if (await saveTextFile(`行きたいところ_${stamp()}.kml`, await exportKml(), 'application/vnd.google-earth.kml+xml')) showToast('KMLを書き出しました', 'success')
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
      <div className="h-full overflow-y-auto pb-8" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <h1 className="px-4 pt-4 text-2xl font-bold">設定</h1>

        <Section title="登録している数">
          <div className="px-4 py-3 grid grid-cols-2 text-center">
            <div><div className="text-xl font-semibold">{spots.length.toLocaleString()}</div><div className="text-xs text-ink-muted">行きたいところ</div></div>
            <div><div className="text-xl font-semibold">{fromApp.toLocaleString()}</div><div className="text-xs text-ink-muted">うち、このアプリで登録</div></div>
          </div>
        </Section>

        <Section title="同期（スマホとパソコンで同じ内容を見る）">
          <SyncSection />
        </Section>

        <Section title="Googleマイマップ">
          <ImportFlow className={row}><span>マイマップのKMLを読み込む</span><span className="text-ink-muted">›</span></ImportFlow>
          <p className={note}>読み込み直しても、アプリで書いたメモ・アプリで登録したスポットは消えません。マイマップ側で増えた分と変わった分だけを取り込みます。</p>
          <button className={row} onClick={() => setDupCheck(true)} disabled={!dups}>
            <span>同じスポットの見直し</span>
            <span className="flex items-center gap-2 text-ink-muted">
              {dups > 0 && <span className="rounded-full px-2.5 py-0.5 text-xs font-medium bg-warn-bg text-warn-text border border-warn-line">{dups.toLocaleString()}組</span>}
              ›
            </span>
          </button>
          <p className={note}>
            {dups
              ? `同じ名前で、同じ場所（約100m以内）に登録されているスポットが ${dups.toLocaleString()}組あります。1組ずつ確かめて、1件にまとめるか、そのまま残すかを選べます。`
              : '同じ名前・同じ場所のスポットはありません。'}
          </p>
          <button className={row} onClick={() => void onExportKml()} disabled={!spots.length}><span>マイマップ用のKMLを書き出す</span><span className="text-ink-muted">›</span></button>
          <p className={note}>マイマップの「インポート」で読ませると、地方別のレイヤ・ピンの色のまま、元の形で見られます。アプリで登録したスポットは青いピンになり、メモの先頭に登録日が入ります。</p>
        </Section>

        <Section title="バックアップ">
          <button className={row} onClick={() => void onBackup()} disabled={!spots.length}><span>バックアップを書き出す</span><span className="text-ink-muted">›</span></button>
          <button className={row} onClick={() => restoreInput.current?.click()}><span>バックアップから戻す</span><span className="text-ink-muted">›</span></button>
          <input ref={restoreInput} type="file" accept=".json,application/json" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setRestoreText) }} />
          <p className={note}>
            {signedIn
              ? 'バックアップは、いまの内容を1つのファイルに控えておくものです。ログイン中に「バックアップから戻す」と、ほかの端末の内容も同じように置き換わります。'
              : 'スポットとメモは、この端末の中だけに保存されています。ほかの端末と自動で揃えるには、上の「同期」でログインしてください。ログインせずに移すときは、バックアップを書き出して、もう一方で戻します。'}
          </p>
        </Section>

        <Section title="都道府県">
          <label className={`${row} cursor-pointer`}>
            <span>都道府県を自動で調べる</span>
            <input type="checkbox" className="w-5 h-5" checked={pref.enabled} onChange={(e) => setPrefLookup(e.target.checked)} />
          </label>
          <p className={note}>
            {pref.running
              ? `調べています… ${pref.done.toLocaleString()} / ${pref.total.toLocaleString()}件`
              : noPref ? `まだ調べていないスポットが ${noPref.toLocaleString()}件あります。` : 'すべてのスポットの都道府県が分かっています。'}
            {' '}スポットの緯度・経度だけを国土地理院のサーバーへ送って調べます。名前とメモは送りません。
          </p>
          {pref.enabled && !pref.running && noPref > 0 && (
            <button className={row} onClick={() => void runPrefLookup()}><span>いますぐ調べる</span><span className="text-ink-muted">›</span></button>
          )}
          <button className={row} onClick={() => setLayerCheck(true)} disabled={!mismatches}>
            <span>レイヤの見直し</span>
            <span className="flex items-center gap-2 text-ink-muted">
              {mismatches > 0 && <span className="rounded-full px-2.5 py-0.5 text-xs font-medium bg-warn-bg text-warn-text border border-warn-line">{mismatches.toLocaleString()}件</span>}
              ›
            </span>
          </button>
          <p className={note}>
            {mismatches
              ? `都道府県から見て、いつもと違うレイヤ（地方）に入っているスポットが ${mismatches.toLocaleString()}件あります。1件ずつ確かめて、移すかそのままにするかを選べます。`
              : 'レイヤ（地方）と都道府県が合わないスポットはありません。'}
          </p>
        </Section>

        <Section title="見た目">
          <Segmented<ThemePref> label="画面の色" value={theme} onChange={setTheme} options={[{ v: 'auto', label: '自動' }, { v: 'light', label: '明るい' }, { v: 'dark', label: '暗い' }]} />
          <Segmented<TextSize> label="文字の大きさ" value={text} onChange={setTextSize} options={[{ v: 'm', label: '標準' }, { v: 'l', label: '大' }, { v: 'xl', label: '特大' }]} />
        </Section>

        <Section title="このアプリ">
          <button className={row} onClick={() => void onCheckUpdate()}><span>更新を確認</span><span className="text-ink-muted text-sm">版 {__APP_VERSION__}</span></button>
          <p className={note}>地図と、検索窓に出る場所の候補は、Googleマップを使います。どちらも通信が必要で、圏外では地図は出ません（リストとメモは圏外でも見られます）。画面の色（明るい・暗い）を変えたときは、アプリを開き直すと地図にも反映されます。</p>
          <p className={note}>今月この端末で使った回数: 場所の候補 {usage.suggest.toLocaleString()}回・候補からの登録 {usage.details.toLocaleString()}回（どちらも月10,000回まで無料。{MONTHLY_STOP.toLocaleString()}回で自動的に止めます）</p>
          <button className={`${row} text-accent-red`} onClick={() => setConfirmClear(true)} disabled={!spots.length}>この端末のスポットをすべて消す</button>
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
