// マイマップのメモ（自由文）から、登録日とジャンルを読み取る。
// メモの書き方は「2023.4.23map見てて…」「[2021.12.12]年末年始計画にて」「20200601RSS…」
// 「2021.05.01訪問済み」など。読み取れないものは無理に埋めず、空のままにする。

const pad = (n: number) => String(n).padStart(2, '0')
const valid = (y: number, m: number, d: number) => y >= 2000 && y <= 2099 && m >= 1 && m <= 12 && d >= 1 && d <= 31

interface Found { date: string; start: number; end: number }

/** 文中の日付をすべて拾う（2023.4.23 / 2023/4/23 / 20230423） */
export function findDates(text: string): Found[] {
  const out: Found[] = []
  // 前後が数字のもの（電話番号や金額の一部）は日付として拾わない
  const re = /(^|[^\d.])(?:(20\d{2})[./](\d{1,2})[./](\d{1,2})|(20\d{2})(\d{2})(\d{2}))(?![\d])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const y = Number(m[2] ?? m[5]), mo = Number(m[3] ?? m[6]), d = Number(m[4] ?? m[7])
    if (!valid(y, mo, d)) continue
    const start = m.index + m[1].length
    out.push({ date: `${y}-${pad(mo)}-${pad(d)}`, start, end: m.index + m[0].length })
  }
  return out
}

// 「2021.05.01訪問済み」のように、訪れた日として書かれた日付は登録日として扱わない
const VISIT_WORD = /^[\s]*(訪問済|初訪問)/

/** 登録日。訪れた日として書かれた日付を除いた、最初の日付 */
export function parseAddedAt(memo: string): string | undefined {
  for (const f of findDates(memo)) {
    if (VISIT_WORD.test(memo.slice(f.end, f.end + 8))) continue
    return f.date
  }
  return undefined
}

// 名前からのジャンル推定。上から順に当てる（「道の駅 ○○温泉」は道の駅、のように具体的なものを先に）
const GENRE_RULES: [string, RegExp][] = [
  ['道の駅', /道の駅/],
  ['美術館・博物館', /美術館|博物館|記念館|資料館|ミュージアム|文学館|科学館|水族館|動物園/],
  ['神社・寺', /神社|神宮|大社|稲荷|天満宮|八幡|観音|不動|寺$|寺[\s（(【]|院$|院[\s（(【]/],
  ['温泉・宿', /温泉|の湯|湯$|旅館|ホテル|の宿|民宿|荘$/],
  ['カフェ・甘味', /カフェ|cafe|喫茶|珈琲|コーヒー|coffee|菓子|パン|ベーカリー|スイーツ|甘味|ジェラート|アイス|ケーキ|茶房|ドーナツ/i],
  ['食事', /食堂|ラーメン|らーめん|中華そば|そば|蕎麦|うどん|寿司|鮨|すし|レストラン|焼肉|定食|餃子|カレー|麺|とんかつ|食事処|居酒屋|亭$|ハンバーグ|焼きそば|お好み焼|丼/],
  ['駅・鉄道', /駅$|駅跡|駅舎|鉄道|線\s|トロッコ|ケーブルカー|ロープウェイ/],
  ['城・史跡', /城$|城跡|城址|跡$|遺跡|古墳|廃|鉱山|炭鉱/],
  ['自然・絶景', /滝|岬|展望|公園|山$|湖|海岸|浜$|ビーチ|峡|島$|橋$|棚田|渓谷|テラス|高原|湿原|池$|洞|岩$|桜|紅葉|花畑/],
]

export function guessGenre(name: string): string | undefined {
  for (const [genre, re] of GENRE_RULES) if (re.test(name)) return genre
  return undefined
}

/**
 * 一覧に出すメモ。先頭の日付が登録日と同じなら省く（登録日は別に出しているので、同じ日付が2つ並ばないように）。
 * 見せ方だけの話で、保存してあるメモは変えない
 */
export function memoPreview(memo: string, addedAt?: string): string {
  const first = findDates(memo)[0]
  const lead = first && first.date === addedAt && /^[\s[［]*$/.test(memo.slice(0, first.start))
  return (lead ? memo.slice(first.end).replace(/^[\]］\s、。:：]+/, '') : memo).replace(/\s*\n\s*/g, ' ').trim()
}

/** 今日の日付 YYYY-MM-DD（端末の時刻で） */
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 2025-01-30 → 2025.1.30（メモの書き方に合わせた表示） */
export function fmtDate(iso?: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return `${y}.${m}.${d}`
}
