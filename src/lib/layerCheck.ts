import type { Spot } from '../types'
import { getSpots, saveSpots } from './store'

// レイヤ（地方）と都道府県の食い違いを見つけて、直し方を提案する。
// マイマップでは地方別のレイヤに手で入れていくので、青森のスポットが「北海道」に入っている、のような入れ違いが起きる。
// ここでは見つけて提案するだけで、勝手には直さない。レイヤを移すと、マイマップ用のKMLでも移した先のレイヤに入る
// （KMLの形は変わらない。何もしなければ、KMLは読み込んだときのまま）。

/** 都道府県 → 地方の、ふつうの分け方。本人の分け方が読み取れないとき（その県のスポットが少ないとき）に使う */
const USUAL: Record<string, string> = {}
const put = (region: string, from: number, to: number) => { for (let i = from; i <= to; i++) USUAL[String(i).padStart(2, '0')] = region }
put('北海道', 1, 1); put('東北', 2, 7); put('関東', 8, 14); put('北陸', 15, 18); put('中部', 19, 23)
put('近畿', 24, 30); put('中国', 31, 35); put('四国', 36, 39); put('九州・沖縄', 40, 47)

const known = (pref: string | undefined): pref is string => !!pref && pref !== '00'

/** 都道府県ごとの「入れるはずのレイヤ」。その県のスポットの過半数が入っているレイヤを、本人の分け方とみなす */
export function layerByPref(spots: Spot[] = getSpots()): Map<string, string> {
  const count = new Map<string, Map<string, number>>()
  for (const s of spots) {
    if (!known(s.pref)) continue
    const n = count.get(s.pref) ?? new Map<string, number>()
    n.set(s.region, (n.get(s.region) ?? 0) + 1)
    count.set(s.pref, n)
  }
  const out = new Map<string, string>(Object.entries(USUAL))
  for (const [pref, n] of count) {
    const total = [...n.values()].reduce((a, b) => a + b, 0)
    const [top, c] = [...n].sort((a, b) => b[1] - a[1])[0]
    // 3件以上あって過半数がそろっていれば、それを本人の分け方とする。少ないうちは、ふつうの分け方
    if ((total >= 3 && c * 2 > total) || !out.has(pref)) out.set(pref, top)
  }
  return out
}

/** その都道府県のスポットを入れるはずのレイヤ */
export const layerOfPref = (pref: string | undefined, spots?: Spot[]): string | null =>
  known(pref) ? layerByPref(spots).get(pref) ?? null : null

/** 「このままにする」を選んだときの印。レイヤか都道府県を変えたら、印は効かなくなる */
const okMark = (s: Spot) => `${s.region}|${s.pref ?? ''}`

export interface LayerMismatch { spot: Spot; suggested: string }

/** レイヤと都道府県が合わないスポット。「このままにする」を選んだものは除く */
export function findLayerMismatches(spots: Spot[] = getSpots()): LayerMismatch[] {
  const layer = layerByPref(spots)
  const out: LayerMismatch[] = []
  for (const s of spots) {
    if (!known(s.pref)) continue
    const suggested = layer.get(s.pref)
    if (!suggested || suggested === s.region || s.layerOk === okMark(s)) continue
    out.push({ spot: s, suggested })
  }
  return out
}

/** レイヤを変えるときの書き換え。マイマップから読み込んだスポットは、読み込んだときのレイヤを覚えておく
 *  （あとでKMLを読み込み直したとき、アプリで移したレイヤが元に戻らないようにするため） */
export const regionPatch = (s: Spot, region: string): Partial<Spot> =>
  region === s.region ? {} : { region, ...(s.origin === 'kml' ? { kmlRegion: s.kmlRegion ?? s.region } : {}) }

/** 提案どおりにレイヤを移す */
export async function moveLayers(list: LayerMismatch[]) {
  const now = Date.now()
  await saveSpots(list.map(({ spot, suggested }) => ({ ...spot, ...regionPatch(spot, suggested), updatedAt: now })))
}

/** いまのレイヤのままにする（次からは提案に出さない） */
export async function keepLayers(list: Spot[]) {
  const now = Date.now()
  await saveSpots(list.map((s) => ({ ...s, layerOk: okMark(s), updatedAt: now })))
}

/** 「移す」「このままにする」を取り消して、開いたときの状態に戻す */
export async function restoreLayers(before: Spot[]) {
  const now = Date.now()
  const cur = new Map(getSpots().map((s) => [s.id, s]))
  await saveSpots(before.filter((b) => cur.has(b.id)).map((b) => ({
    ...cur.get(b.id)!, region: b.region, kmlRegion: b.kmlRegion, pref: b.pref, layerOk: b.layerOk, updatedAt: now,
  })))
}
