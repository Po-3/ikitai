import type { Spot } from '../types'
import { getMeta, setMeta } from './db'
import { buildKml, memoForExport, parseKml, placeKey, spotFromPlace, type KmlPlace } from './kml'
import { parseAddedAt } from './memoParse'
import { distSq } from './geo'
import { getSpots, newId, saveSpots } from './store'
import { setSyncedMeta } from './sync'

export interface ImportResult {
  total: number
  added: number
  updated: number
  /** 両方で書き換えていたため、アプリ側のメモを残したもの */
  keptApp: number
  /** 線や面など、点でないため読み飛ばした数 */
  skipped: number
  /** 以前マイマップから読み込んだが、今回のファイルに無かったもの */
  missing: Spot[]
}

const coordKey = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`
// 同じ名前でこの距離より近ければ「ピンを動かした」とみなす（約500m）
const MOVED_SQ = (0.5 / 111.32) ** 2

/**
 * マイマップのKMLを読み込む。2回目以降は差分だけを反映し、アプリ側の記録は消さない。
 * - 同じピン（名前＋座標が同じ）: マイマップ側でメモが変わっていれば取り込む。アプリで書き換えたメモは残す
 * - 名前だけ・位置だけ変わったピン: 同じものとして追いかける
 * - レイヤ（地方）: マイマップ側で移していれば取り込む。アプリで移したレイヤは残す
 * - ジャンル・都道府県は、アプリ側をそのまま残す
 * - アプリで登録したスポットも、書き出したKMLをマイマップに入れて書き出し直せば、ファイルに入ってくる。
 *   名前と位置で見分けて、同じスポットとしてつなぐ（別のものとして足すと、二重に登録されてしまう）
 */
export async function importKml(source: string): Promise<ImportResult> {
  const file = parseKml(source)
  const mine = getSpots().filter((s) => s.origin === 'kml')
  const byKey = new Map(mine.filter((s) => s.kmlKey).map((s) => [s.kmlKey!, s]))
  const matched = new Set<string>()
  let pending: KmlPlace[] = []
  const changed: Spot[] = []
  const seqOf = new Map(file.places.map((p, i) => [p, i]))
  let added = 0, updated = 0, keptApp = 0

  const apply = (cur: Spot, p: KmlPlace) => {
    matched.add(cur.id)
    // レイヤは、マイマップ側で前回の読み込みから変わったときだけ取り込む（アプリで移したレイヤを元に戻さない）
    const fileRegionWas = cur.kmlRegion ?? cur.region
    const region = p.region !== fileRegionWas ? p.region : cur.region
    const next: Spot = { ...cur, name: p.name, lat: p.lat, lng: p.lng, region, kmlKey: p.key, kmlStyle: p.style, seq: seqOf.get(p)! }
    // アプリのレイヤとマイマップのレイヤが違う間だけ、マイマップ側のレイヤを覚えておく
    if (region !== p.region) next.kmlRegion = p.region
    else delete next.kmlRegion
    if (p.memo !== cur.kmlMemo) {
      // マイマップ側でメモが変わった。アプリで書き換えていなければ取り込む
      if (cur.memo === (cur.kmlMemo ?? '')) next.memo = p.memo
      else keptApp++
      next.kmlMemo = p.memo
    }
    // 位置が変わったら、都道府県は調べ直す
    if (next.lat !== cur.lat || next.lng !== cur.lng) next.pref = undefined
    // 登録日がまだ無く、マイマップ側でメモに日付が足されていれば、それを登録日にする
    if (!cur.addedAt && next.memo !== cur.memo) next.addedAt = parseAddedAt(next.memo)
    const same = next.name === cur.name && next.lat === cur.lat && next.lng === cur.lng && next.region === cur.region
      && next.kmlRegion === cur.kmlRegion && next.memo === cur.memo && next.kmlMemo === cur.kmlMemo && next.kmlKey === cur.kmlKey && next.kmlStyle === cur.kmlStyle && next.seq === cur.seq
    if (!same) { changed.push({ ...next, updatedAt: Date.now() }); updated++ }
  }

  // 「同じスポットの見直し」で1件にまとめたピンは、まとめた先のスポットが代わりを務める（もう一度は足さない）
  const mergedInto = new Map<string, Spot>()
  for (const s of getSpots()) for (const k of s.mergedKeys ?? []) mergedInto.set(k, s)
  const absorbed: [KmlPlace, Spot][] = []

  for (const p of file.places) {
    const cur = byKey.get(p.key)
    if (cur && !matched.has(cur.id)) apply(cur, p)
    else if (mergedInto.has(p.key)) absorbed.push([p, mergedInto.get(p.key)!])
    else pending.push(p)
  }
  // まとめた先のスポット自身のピンがマイマップから無くなっていたら、まとめたほうのピンを引き継ぐ
  for (const [p, holder] of absorbed) {
    if (holder.origin !== 'kml' || matched.has(holder.id)) continue
    const rest = (holder.mergedKeys ?? []).filter((k) => k !== p.key)
    apply({ ...holder, mergedKeys: rest.length ? rest : undefined }, p)
  }

  // アプリで登録したスポットを、マイマップのピンとつなぐ。以後は、マイマップ由来のスポットと同じに扱う
  const adopt = (cur: Spot, p: KmlPlace) => {
    const sent = memoForExport(cur)
    // 書き出したままのメモ、またはそれに書き足したメモなら、マイマップ側を使う。違っていれば、アプリ側のメモを残す
    // （残すときも、書き出しで先頭に付けていた登録日は、メモの中に入れておく。次の書き出しで日付が消えないように）
    const theirs = p.memo === sent || p.memo.includes(cur.memo)
    apply({ ...cur, origin: 'kml', memo: theirs ? cur.memo : sent, kmlMemo: theirs ? cur.memo : p.memo, ...(cur.region !== p.region ? { kmlRegion: p.region } : {}) }, p)
    if (!theirs) keptApp++
  }
  const apps = getSpots().filter((s) => s.origin === 'app')
  const byPlace = new Map<string, Spot[]>()
  for (const s of apps) { const k = placeKey(s.name, s.lat, s.lng); byPlace.set(k, [...(byPlace.get(k) ?? []), s]) }
  pending = pending.filter((p) => {
    const cur = byPlace.get(placeKey(p.name, p.lat, p.lng))?.find((s) => !matched.has(s.id))
    if (cur) adopt(cur, p)
    return !cur
  })

  // 鍵が合わなかったもの同士を、位置（名前を変えた）→ 名前と近さ（ピンを動かした）の順に突き合わせる
  const rest = () => mine.filter((s) => !matched.has(s.id))
  const fresh: KmlPlace[] = []
  for (const p of pending) {
    const pool = rest()
    const cur = pool.find((s) => coordKey(s) === coordKey(p))
      ?? pool.find((s) => s.name === p.name && distSq(s, p) < MOVED_SQ)
    if (cur) { apply(cur, p); continue }
    // アプリで登録したもののうち、マイマップでピンを動かしたもの
    const app = apps.find((s) => !matched.has(s.id) && s.name === p.name && distSq(s, p) < MOVED_SQ)
    if (app) adopt(app, p)
    else fresh.push(p)
  }
  for (const p of fresh) { changed.push(spotFromPlace(p, newId(), seqOf.get(p)!)); added++ }

  await saveSpots(changed)
  // ピンの見た目の定義と地図の名前は、マイマップへ戻すKMLに必要。ログイン中は、ほかの端末にも渡す
  if (file.styles !== (await getMeta('kmlStyles'))) await setSyncedMeta('kmlStyles', file.styles)
  if (file.docName && file.docName !== (await getMeta('docName'))) await setSyncedMeta('docName', file.docName)
  await setMeta('lastImport', new Date().toISOString())
  return { total: file.places.length, added, updated, keptApp, skipped: file.skipped, missing: rest() }
}

/** マイマップへ戻すためのKMLを作る */
export async function exportKml(): Promise<string> {
  const styles = (await getMeta('kmlStyles')) ?? ''
  const name = (await getMeta('docName')) ?? '行きたいところ'
  return buildKml(getSpots(), name, styles)
}
