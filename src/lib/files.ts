import type { Spot } from '../types'
import { getMeta, setMeta } from './db'
import { getSpots, replaceAll } from './store'
import { setSyncedMeta } from './sync'

/** 文字のファイルを端末へ保存する。スマホでは共有の画面（ファイルに保存など）を出し、PCではダウンロードする */
export async function saveTextFile(name: string, content: string, mime: string): Promise<boolean> {
  const file = new File([content], name, { type: mime })
  const touch = navigator.maxTouchPoints > 0
  if (touch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return false // 共有の画面を閉じただけ
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
  return true
}

/** ファイル名に付ける日付 20261224 */
export const stamp = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}` }

// ---------- バックアップ（アプリの記録を丸ごと。機種変更やPCとの行き来に使う） ----------

interface Backup { app: 'ikitai'; version: 1; exportedAt: string; docName?: string; kmlStyles?: string; spots: Spot[] }

export async function buildBackup(): Promise<string> {
  const b: Backup = {
    app: 'ikitai', version: 1, exportedAt: new Date().toISOString(),
    docName: await getMeta('docName'), kmlStyles: await getMeta('kmlStyles'), spots: getSpots(),
  }
  return JSON.stringify(b)
}

/** バックアップで端末の中身を置き換える。戻した件数を返す */
export async function restoreBackup(source: string): Promise<number> {
  let b: Backup
  try { b = JSON.parse(source) as Backup } catch { throw new Error('バックアップのファイルとして読めませんでした') }
  if (b?.app !== 'ikitai' || !Array.isArray(b.spots)) throw new Error('このアプリのバックアップではないようです')
  const ok = b.spots.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && Number.isFinite(s.lat) && Number.isFinite(s.lng))
  // 中身の無いファイルで、いまの内容を全部消してしまわないようにする
  if (!ok.length) throw new Error('このバックアップには、スポットが1件も入っていません。いまの内容は、そのまま残しています')
  await replaceAll(ok.map((s) => ({ ...s, region: s.region || 'その他', memo: s.memo ?? '', origin: s.origin ?? 'app', seq: s.seq ?? 0 })))
  if (b.kmlStyles != null) await setSyncedMeta('kmlStyles', b.kmlStyles)
  if (b.docName) await setSyncedMeta('docName', b.docName)
  return ok.length
}
