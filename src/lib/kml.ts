import type { Spot } from '../types'
import { REGIONS } from '../types'
import { findDates, fmtDate, guessGenre, parseAddedAt } from './memoParse'

// Googleマイマップの KML を読み書きする。
// 読み込み: レイヤ（Folder）＝地方、ピン（Placemark）＝スポット、説明（description）＝メモ。
// 書き出し: 同じ形に戻す。マイマップの「インポート」で読ませると、今までと同じように見られる。

export interface KmlPlace {
  name: string
  lat: number
  lng: number
  region: string
  memo: string
  style?: string
  key: string
}

export interface KmlFile {
  docName: string
  places: KmlPlace[]
  /** 元のファイルにあったピンの見た目の定義（Style / StyleMap）。書き出しでそのまま戻す */
  styles: string
  /** 点以外（線・面）で読み飛ばした数 */
  skipped: number
}

const NS = 'http://www.opengis.net/kml/2.2'
const child = (el: Element, tag: string): Element | null => {
  for (const c of Array.from(el.children)) if (c.localName === tag) return c
  return null
}
const text = (el: Element, tag: string): string => child(el, tag)?.textContent ?? ''

/** メモの <br> を改行へ。マイマップは改行を <br> で持つ */
const memoFromHtml = (s: string) => s.replace(/<br\s*\/?>/gi, '\n').replace(/\r/g, '').trim()

export const placeKey = (name: string, lat: number, lng: number) => `${name}|${lat.toFixed(6)},${lng.toFixed(6)}`

export function parseKml(source: string): KmlFile {
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('KMLとして読めませんでした')
  const root = doc.getElementsByTagNameNS(NS, 'Document')[0] ?? doc.getElementsByTagName('Document')[0]
  if (!root) throw new Error('KMLの中に地図のデータが見つかりませんでした')

  const places: KmlPlace[] = []
  const seen = new Map<string, number>()
  let skipped = 0
  const readPlacemark = (pm: Element, region: string) => {
    const point = child(pm, 'Point')
    const coords = point ? text(point, 'coordinates').trim().split(',') : []
    const lng = Number(coords[0]), lat = Number(coords[1])
    if (!point || !Number.isFinite(lat) || !Number.isFinite(lng)) { skipped++; return }
    const name = text(pm, 'name').trim() || '（名前なし）'
    // 同じ名前・同じ位置のピンが2つあっても、別のものとして扱えるよう番号を足す
    const base = placeKey(name, lat, lng)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    places.push({
      name, lat, lng, region,
      memo: memoFromHtml(text(pm, 'description')),
      style: text(pm, 'styleUrl').trim() || undefined,
      key: n === 1 ? base : `${base}#${n}`,
    })
  }
  const walk = (el: Element, region: string) => {
    for (const c of Array.from(el.children)) {
      if (c.localName === 'Placemark') readPlacemark(c, region)
      else if (c.localName === 'Folder') walk(c, text(c, 'name').trim() || region)
    }
  }
  walk(root, 'その他')
  // 中身の無いファイルを読み込むと、いまのスポットが全部「マイマップから無くなった」ことになるので、ここで止める
  if (!places.length) {
    throw new Error(doc.getElementsByTagName('NetworkLink').length || doc.getElementsByTagNameNS(NS, 'NetworkLink').length
      ? 'このKMLには、地図へのリンクだけが入っています。マイマップで書き出すとき「ネットワークリンク KML で…」のチェックを外してください'
      : 'このKMLには、スポット（ピン）が1件も入っていません')
  }

  const ser = new XMLSerializer()
  const styles = Array.from(root.children)
    .filter((c) => c.localName === 'Style' || c.localName === 'StyleMap')
    .map((c) => ser.serializeToString(c).replace(` xmlns="${NS}"`, ''))
    .join('\n')

  return { docName: text(root, 'name').trim(), places, styles, skipped }
}

/** 読み込んだピン1つを、アプリのスポットにする */
export function spotFromPlace(p: KmlPlace, id: string, seq: number): Spot {
  return {
    id, name: p.name, lat: p.lat, lng: p.lng, region: p.region, memo: p.memo,
    addedAt: parseAddedAt(p.memo),
    genre: guessGenre(p.name),
    origin: 'kml', kmlKey: p.key, kmlMemo: p.memo, kmlStyle: p.style, seq,
    updatedAt: Date.now(),
  }
}

// ---------- 書き出し ----------

// XMLに書けない文字（目に見えない制御文字など。PDFやほかのアプリから貼り付けたメモに混ざることがある）。
// 1文字でも残ると、ファイル全体がマイマップで読めなくなるので、書き出すときに除く（改行とタブは残す）
// 絵文字などの2つ組の文字はそのまま残し、片割れだけになったものは除く
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\ud800-\udbff][\udc00-\udfff]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/g, (c) => (c.length === 2 ? c : ''))
const esc = (s: string) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const cdata = (s: string) => `<![CDATA[${clean(s).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`

// アプリで登録したスポットのピン（マイマップでいちばん多く使っている青いピン）
const BLUE = '#icon-1899-0288D1'

/** マイマップが書き出すのと同じ形の、ピンの見た目の定義 */
function styleBlock(id: string, hex: string): string {
  const kmlColor = `ff${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toLowerCase()
  const one = (state: string, label: number) => `    <Style id="${id}-${state}">
      <IconStyle>
        <color>${kmlColor}</color>
        <scale>1</scale>
        <Icon>
          <href>https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png</href>
        </Icon>
        <hotSpot x="32" xunits="pixels" y="64" yunits="insetPixels"/>
      </IconStyle>
      <LabelStyle>
        <scale>${label}</scale>
      </LabelStyle>
    </Style>`
  return `${one('normal', 0)}
${one('highlight', 1)}
    <StyleMap id="${id}">
      <Pair>
        <key>normal</key>
        <styleUrl>#${id}-normal</styleUrl>
      </Pair>
      <Pair>
        <key>highlight</key>
        <styleUrl>#${id}-highlight</styleUrl>
      </Pair>
    </StyleMap>`
}

/** 書き出すときのメモ。アプリで登録したものは、マイマップでの書き方に合わせて先頭に登録日を付ける（「2026.12.24…」） */
export function memoForExport(s: Spot): string {
  if (s.origin === 'app' && s.addedAt && !findDates(s.memo).length) return s.memo ? `${fmtDate(s.addedAt)}${s.memo}` : `${fmtDate(s.addedAt)}登録`
  return s.memo
}

/** 書き出すときのピンの色と形。読み込んだときのものをそのまま戻す */
function styleForExport(s: Spot, memo: string): string {
  const st = s.kmlStyle ?? BLUE
  // マイマップは、説明（メモ）の無いピンに -nodesc 付きの見た目を使う。アプリでメモを足したら外す
  return memo ? st.replace(/-nodesc$/, '') : st
}

export function buildKml(spots: Spot[], docName: string, originalStyles: string): string {
  const order = [...REGIONS] as string[]
  for (const s of spots) if (!order.includes(s.region)) order.push(s.region)
  const used = new Set<string>()
  const folders = order.map((region) => {
    const list = spots.filter((s) => s.region === region)
    if (!list.length) return ''
    const marks = list.map((s) => {
      const memo = memoForExport(s)
      const style = styleForExport(s, memo)
      used.add(style.slice(1))
      return `      <Placemark>
        <name>${esc(s.name)}</name>
${memo ? `        <description>${cdata(memo.replace(/\n/g, '<br>'))}</description>\n` : ''}        <styleUrl>${esc(style)}</styleUrl>
        <Point>
          <coordinates>
            ${s.lng},${s.lat},0
          </coordinates>
        </Point>
      </Placemark>`
    }).join('\n')
    return `    <Folder>
      <name>${esc(region)}</name>
${marks}
    </Folder>`
  }).filter(Boolean).join('\n')

  // 元のファイルに無い見た目（アプリで足した青・オレンジなど）だけ、定義を足す
  const extra = [...used]
    .filter((id) => !originalStyles.includes(`id="${id}"`))
    .map((id) => { const m = /^icon-\d+-([0-9A-Fa-f]{6})/.exec(id); return m ? styleBlock(id, m[1]) : '' })
    .filter(Boolean)
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="${NS}">
  <Document>
    <name>${esc(docName)}</name>
    <description/>
${[originalStyles && originalStyles.split('\n').map((l) => `    ${l}`).join('\n'), extra].filter(Boolean).join('\n')}
${folders}
  </Document>
</kml>
`
}
