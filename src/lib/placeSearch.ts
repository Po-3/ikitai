import type { Spot } from '../types'
import { distSq } from './geo'
import { loadPlacesLib } from './google'
import type { Bounds } from './mapEngine'
import { guessGenre } from './memoParse'
import { PREF_NAMES } from './prefNames'

// Googleの場所の候補（Places の Autocomplete）と、選んだ場所の位置・住所（Place Details）。
// 料金（2026-12-24 に公式の料金表で確認）:
//  - 候補の問い合わせ: 1回ごとに「Autocomplete Requests」。月10,000回まで無料
//  - 選んだ場所の詳細: 「Place Details Essentials」。月10,000回まで無料
// 文字を打つたびに数えられるので、打ち終わりを少し待ってから問い合わせ、同じ言葉は結果を使い回す。
// 詳細で取り出す項目は Essentials の範囲だけにする。名前（displayName）は Pro の区分になるので取らず、
// 候補に付いてくる名前を使う。セッション（sessionToken）は使わない。使うと、終わり方によって
// 別の高い区分で数えられることがあり、料金が読みにくくなるため。

/** 場所の候補（まだ位置は分からない） */
export interface PlaceSuggestion {
  id: string
  name: string
  /** 住所などの補足 */
  sub: string
  /** 基準の場所からの直線距離（m）。基準を渡したときだけ */
  meters?: number
}

export interface PlaceHit {
  id: string
  name: string
  address: string
  lat: number
  lng: number
  /** 都道府県コード2桁。住所から分かったときだけ */
  pref?: string
  genre?: string
}

const DETAIL_FIELDS = ['location', 'formattedAddress', 'addressComponents', 'types']
const PREF_CODE = new Map(Object.entries(PREF_NAMES).map(([code, name]) => [name, code]))

// Googleの場所の種類 → このアプリのジャンル。上から順に、最初に当たったものを使う
const TYPE_RULES: [string, RegExp][] = [
  ['道の駅', /^rest_stop$/],
  ['カフェ・甘味', /^(cafe|coffee_shop|bakery|tea_house|confectionery|cat_cafe|dog_cafe)$|dessert|ice_cream|donut|candy|chocolate/],
  ['食事', /restaurant$|^(food|meal_takeaway|meal_delivery|bar|pub|izakaya|food_court|diner|deli)$/],
  ['神社・寺', /^(shinto_shrine|buddhist_temple|place_of_worship|church|hindu_temple|mosque|synagogue)$/],
  ['美術館・博物館', /^(museum|art_gallery|aquarium|zoo|planetarium)$/],
  ['温泉・宿', /^(lodging|hotel|japanese_inn|inn|guest_house|hostel|resort_hotel|bed_and_breakfast|campground|spa|public_bath|sauna)$/],
  ['城・史跡', /^(castle|historical_landmark|historical_place|monument|cultural_landmark)$/],
  ['駅・鉄道', /^(train_station|subway_station|light_rail_station|transit_station)$/],
  ['自然・絶景', /^(park|national_park|state_park|hiking_area|beach|garden|botanical_garden|natural_feature|observation_deck|scenic_spot)$/],
  ['買い物', /store$|^(shopping_mall|market|supermarket|gift_shop)$/],
]
function genreFromTypes(types: string[]): string | undefined {
  for (const [genre, re] of TYPE_RULES) if (types.some((t) => re.test(t))) return genre
  return undefined
}

/** 「日本、〒100-0005 東京都千代田区…」→「東京都千代田区…」 */
const cleanAddress = (a: string) => a.replace(/^日本、\s*/, '').replace(/^〒?\d{3}-?\d{4}\s*/, '').trim()

const suggestCache = new Map<string, PlaceSuggestion[]>()
const predictions = new Map<string, google.maps.places.PlacePrediction>()
const detailCache = new Map<string, PlaceHit>()

// ---- 使った回数の控え（この端末の分だけ）。無料枠を超えて請求が出ないよう、手前で止める
const USAGE_KEY = 'ik-places-usage'
/** 無料枠（どちらも月10,000回）の手前で止める回数 */
export const MONTHLY_STOP = 9000
export interface PlacesUsage { month: string; suggest: number; details: number }

export function getPlacesUsage(): PlacesUsage {
  const month = new Date().toISOString().slice(0, 7)
  try {
    const u = JSON.parse(localStorage.getItem(USAGE_KEY) ?? 'null') as PlacesUsage | null
    if (u && u.month === month) return u
  } catch { /* 壊れていたら数え直す */ }
  return { month, suggest: 0, details: 0 }
}
function countUse(kind: 'suggest' | 'details') {
  const u = getPlacesUsage()
  u[kind] += 1
  try { localStorage.setItem(USAGE_KEY, JSON.stringify(u)) } catch { /* 保存できなくても動く */ }
}
function checkCap(kind: 'suggest' | 'details') {
  if (getPlacesUsage()[kind] >= MONTHLY_STOP) throw new Error('local-cap')
}

/** 候補を問い合わせる最短の文字数（1文字では絞れず、回数だけ増える） */
export const MIN_QUERY = 2

/** 打った言葉から、場所の候補を出す。bias は、いま地図に見えている範囲（その近くを優先する。範囲の外も出る） */
export async function suggestPlaces(input: string, bias: Bounds | null, origin?: { lat: number; lng: number } | null): Promise<PlaceSuggestion[]> {
  const q = input.trim()
  if (q.length < MIN_QUERY) return []
  const key = `${q}|${bias ? [bias.west, bias.south, bias.east, bias.north].map((n) => n.toFixed(1)).join(',') : ''}|${origin ? `${origin.lat.toFixed(2)},${origin.lng.toFixed(2)}` : ''}`
  const cached = suggestCache.get(key)
  if (cached) return cached
  checkCap('suggest')
  const { AutocompleteSuggestion } = await loadPlacesLib()
  const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
    input: q,
    language: 'ja',
    region: 'jp',
    includedRegionCodes: ['jp'],
    ...(bias ? { locationBias: bias } : {}),
    // 基準の場所を渡すと、候補ごとの距離が返ってくる（料金は変わらない）
    ...(origin ? { origin: { lat: origin.lat, lng: origin.lng } } : {}),
  })
  countUse('suggest') // 断られた問い合わせは数えない（Googleも数えない）
  const out: PlaceSuggestion[] = []
  for (const s of suggestions) {
    const p = s.placePrediction
    if (!p) continue
    const name = (p.mainText?.text ?? p.text.text).trim()
    if (!name) continue
    predictions.set(p.placeId, p)
    out.push({ id: p.placeId, name, sub: cleanAddress(p.secondaryText?.text ?? ''), meters: p.distanceMeters ?? undefined })
  }
  suggestCache.set(key, out)
  return out
}

/** 候補を選んだ。位置・住所・都道府県・ジャンルを取り出す */
export async function placeDetails(s: PlaceSuggestion): Promise<PlaceHit> {
  const cached = detailCache.get(s.id)
  if (cached) return cached
  const prediction = predictions.get(s.id)
  if (!prediction) throw new Error('候補の情報が見つかりません。もう一度探してください')
  checkCap('details')
  const place = prediction.toPlace()
  await place.fetchFields({ fields: DETAIL_FIELDS })
  countUse('details')
  const loc = place.location
  if (!loc) throw new Error('この場所の位置が分かりませんでした')
  const prefName = place.addressComponents?.find((c) => c.types.includes('administrative_area_level_1'))?.longText
  const hit: PlaceHit = {
    id: s.id,
    name: s.name,
    address: cleanAddress(place.formattedAddress ?? '') || s.sub,
    lat: Number(loc.lat().toFixed(6)),
    lng: Number(loc.lng().toFixed(6)),
    pref: prefName ? PREF_CODE.get(prefName) : undefined,
    genre: guessGenre(s.name) ?? genreFromTypes(place.types ?? []),
  }
  detailCache.set(s.id, hit)
  return hit
}

/** 検索で失敗したときの、画面に出す説明 */
export function searchErrorMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (m === 'no-key') return 'Googleのキーが設定されていないため、場所の候補は出せません。'
  if (m === 'local-cap') return `今月この端末で使った回数が ${MONTHLY_STOP.toLocaleString()}回に達したため、場所の候補を止めています（無料枠は月10,000回）。来月になると戻ります。`
  if (m === 'offline' || m === 'timeout') return '通信できませんでした。電波の良い場所でもう一度お試しください。'
  if (/has not been used|is disabled|not enabled|PERMISSION[_ ]DENIED|not authorized|ApiNotActivated/i.test(m)) {
    return 'Googleの場所の候補は、まだ使えません。Google Cloud で「Places API (New)」を有効にし、キーの「API の制限」にも足す必要があります。'
  }
  if (/quota|RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT/i.test(m)) return '今日の上限に達したため、場所の候補を出せません。明日もう一度お試しください。'
  return `場所の候補を出せませんでした。（${m.slice(0, 120)}）`
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
// 約300m（度の二乗）
const NEAR = (0.3 / 111.32) ** 2
// 約100m。同じ名前でこれより近ければ「同じ場所」（同じ住所）とみなす。
// スポットには住所を保存していないので、位置の近さで見る
const SAME_PLACE = (0.1 / 111.32) ** 2

type Named = { name: string; lat: number; lng: number }

/** 二重登録になるスポット。名前が同じで、場所も同じ（約100m以内）ものだけ。
 *  同じ場所でも名前が違えば別のスポット、同じ名前でも場所が違えば別のスポットとして登録できる */
export function findDuplicate(at: Named, spots: Spot[]): Spot | undefined {
  const n = norm(at.name)
  if (!n) return undefined
  let best: Spot | undefined, bd = Infinity
  for (const s of spots) {
    const d = distSq(at, s)
    if (d <= SAME_PLACE && d < bd && norm(s.name) === n) { best = s; bd = d }
  }
  return best
}

/** 打った言葉と、名前がそのまま同じか（全角・半角や空白の違いは無視する） */
export const isExactName = (name: string, query: string) => norm(name) === norm(query)

/** 候補のうち、もう登録してある場所を外す（同じ店を、登録済みと候補の2か所に出さないため）。
 *  候補には位置が付いていないので、登録済みと同じ名前の候補だけ位置を取り寄せて、近さで確かめる。
 *  名前が同じでも離れた別の場所なら残す。取り寄せた位置は、その候補を選んだときにそのまま使う */
export async function dropRegistered(list: PlaceSuggestion[], spots: Spot[]): Promise<{ list: PlaceSuggestion[]; hidden: number }> {
  const names = new Set(spots.map((s) => norm(s.name)))
  const keep = await Promise.all(list.map(async (c) => {
    if (!names.has(norm(c.name))) return true
    try { return !findDuplicate(await placeDetails(c), spots) } catch { return true }
  }))
  const out = list.filter((_, i) => keep[i])
  return { list: out, hidden: list.length - out.length }
}

/** 近く（約300m以内）にある、名前の似た登録済みスポット（同じ名前か、どちらかがもう一方を含む）。
 *  二重登録とは限らないので、知らせるだけにする。場所が近いだけでは拾わない（同じ建物の別の店を取り違えないため） */
export function findRegistered(hit: Named, spots: Spot[]): Spot | undefined {
  const n = norm(hit.name)
  if (!n) return undefined
  let best: Spot | undefined, bd = Infinity
  for (const s of spots) {
    const d = distSq(hit, s)
    if (d > NEAR || d >= bd) continue
    const sn = norm(s.name)
    if (sn === n || (sn.length >= 2 && n.length >= 2 && (sn.includes(n) || n.includes(sn)))) { best = s; bd = d }
  }
  return best
}
