import Dexie, { type Table } from 'dexie'
import type { Spot } from '../types'

// スポットとメモは、この端末の中（IndexedDB）に置く。
// 設定でログインしたときだけ、同じ内容をクラウドにも預けて、ほかの端末と揃える（lib/sync.ts）。
interface Meta { key: string; value: string }
/** まだクラウドへ送っていない変更。removed は、この端末で消したスポット。at は変えた時刻（ミリ秒） */
export interface OutboxItem { id: string; removed: boolean; at: number }

class IkitaiDb extends Dexie {
  spots!: Table<Spot, string>
  meta!: Table<Meta, string>
  outbox!: Table<OutboxItem, string>
  constructor() {
    super('ikitai')
    this.version(1).stores({ spots: 'id, kmlKey', meta: 'key' })
    this.version(2).stores({ spots: 'id, kmlKey', meta: 'key', outbox: 'id' })
  }
}

export const db = new IkitaiDb()

export const getMeta = async (key: string): Promise<string | undefined> => (await db.meta.get(key))?.value
export const setMeta = (key: string, value: string) => db.meta.put({ key, value })

/** ブラウザが容量不足のときに勝手に消さないよう、保存の継続を頼む（断られても動く） */
export function requestPersist() {
  try { void navigator.storage?.persist?.() } catch { /* 対応していない端末 */ }
}
