import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Spot } from '../types'
import { requestPersist } from '../lib/db'
import { findDupGroups } from '../lib/dupCheck'
import { importKml } from '../lib/importKml'
import { hasAnsweredPrefLookup, runPrefLookup, setPrefLookup } from '../lib/pref'
import { removeSpots, saveSpots } from '../lib/store'
import { showToast } from '../lib/toast'
import ConfirmSheet from './ConfirmSheet'
import Spinner from './Spinner'

// 読み込みのあとの確認（アプリの一番外側に置く ImportDialogs が出す）。
// 最初の画面から読み込むと、読み込みが済んだ時点でその画面ごと入れ替わるため、ボタンの中には置けない。
let dialog: { missing: Spot[] | null; askPref: boolean } = { missing: null, askPref: false }
const listeners = new Set<() => void>()
const setDialog = (d: typeof dialog) => { dialog = d; listeners.forEach((l) => l()) }
const afterMissing = () => {
  if (!hasAnsweredPrefLookup()) setDialog({ missing: null, askPref: true })
  else { setDialog({ missing: null, askPref: false }); void runPrefLookup() }
}

/**
 * マイマップのKMLを選んで読み込むボタン。読み込みのあとに必要な確認は ImportDialogs が出す:
 *  - マイマップから無くなっていたピンを、アプリからも消すか
 *  - 都道府県を自動で調べるか（座標を国土地理院へ送るので、初回に必ずたずねる）
 */
export default function ImportFlow({ className, children }: { className: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const onFile = async (file: File) => {
    if (/\.kmz$/i.test(file.name)) { showToast('KMZ は読めません。マイマップで「KML にエクスポート」を選んで書き出してください', 'error'); return }
    setBusy(true)
    try {
      const r = await importKml(await file.text())
      requestPersist()
      const parts = [`${r.total.toLocaleString()}件を読み込みました`]
      if (r.added && r.added !== r.total) parts.push(`新しく ${r.added}件`)
      if (r.updated) parts.push(`更新 ${r.updated}件`)
      if (r.keptApp) parts.push(`アプリのメモを優先 ${r.keptApp}件`)
      if (r.skipped) parts.push(`点でないため読み飛ばし ${r.skipped}件`)
      const dups = findDupGroups().length
      if (dups) parts.push(`同じ名前・同じ場所のスポットが ${dups}組あります（設定の「登録内容の見直し」で確かめられます）`)
      showToast(parts.join('、'), 'success')
      if (r.missing.length) setDialog({ missing: r.missing, askPref: false })
      else afterMissing()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '読み込めませんでした', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <span className="inline-flex items-center gap-2"><Spinner className="w-4 h-4" />読み込み中…</span> : children}
      </button>
      <input
        ref={input}
        type="file"
        // accept は付けない。iPhone は KML という種類を知らず、付けるとファイルが薄い表示になって選べない
        // （2026-12-24 にシミュレーターで確認）。中身がKMLでなければ、読み込みのときに知らせる
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f) }}
      />
    </>
  )
}

export function ImportDialogs() {
  const { missing, askPref } = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => dialog)
  return (
    <>
      {missing && (
        <ConfirmSheet
          title={`マイマップに無くなったピンが ${missing.length}件あります`}
          message={`${missing.slice(0, 5).map((s) => `・${s.name}`).join('\n')}${missing.length > 5 ? `\nほか ${missing.length - 5}件` : ''}\n\nアプリからも消しますか？アプリで書いたメモも一緒に消えます。`}
          confirmLabel="アプリからも消す"
          cancelLabel="残しておく"
          danger
          onConfirm={() => { const ids = missing.map((s) => s.id); void removeSpots(ids).then(() => showToast(`${ids.length}件を消しました`, 'info', { label: '元に戻す', run: () => void saveSpots(missing).then(() => showToast('元に戻しました', 'success')) })); afterMissing() }}
          onCancel={afterMissing}
        />
      )}
      {askPref && (
        <ConfirmSheet
          title="都道府県を自動で調べますか？"
          message={'マイマップには地方までしか入っていないため、座標から都道府県を調べます。\n\nスポットの緯度・経度だけを国土地理院のサーバーへ送ります。名前とメモは送りません。あとから設定で変えられます。'}
          confirmLabel="調べる"
          cancelLabel="あとで"
          onConfirm={() => { setDialog({ missing: null, askPref: false }); setPrefLookup(true) }}
          onCancel={() => { setDialog({ missing: null, askPref: false }); setPrefLookup(false) }}
        />
      )}
    </>
  )
}
