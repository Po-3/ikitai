import Supercluster from 'supercluster'
import { loadMapsLib, onAuthFailure } from './google'
import { genrePath } from './genreIcons'
import { isDark } from './theme'

// 地図（Googleマップ）。スポットは数千件あるので、1件ずつ部品を置かずに、地図の上へ重ねた
// 1枚のキャンバスにまとめて描く（マンホールのアプリのGoogle表示と同じ方式）。
// 引いた縮尺では、近いスポットを件数入りの丸にまとめる。
// 縮尺（zoom）の数値は、すべてGoogleマップの数え方。

export type LngLat = [number, number]
export interface Dot { id: string; lng: number; lat: number; name: string; genre?: string }
export interface Bounds { west: number; south: number; east: number; north: number }

export interface MapEngine {
  setDots(dots: Dot[]): void
  /** 選んだスポットにピンを立てる（name は、ピンの上の吹き出しに出す名前。genre は、中に入れる絵）。null で外す。
   *  fresh は、まだ登録していない場所の印。登録済みの赤と見分けられるよう、グレーで描く */
  select(c: LngLat | null, name?: string, genre?: string, fresh?: boolean): void
  setMe(c: LngLat | null): void
  /** offsetY: 目的地を画面中央から縦にずらす量(px)。負の値で上へ（下のシートに隠れないようにする） */
  flyTo(c: LngLat, zoom?: number, offsetY?: number): void
  fitTo(points: LngLat[], tight?: boolean): void
  /** パソコン向けの操作を出す（拡大・縮小のボタン） */
  setDesktop(on: boolean): void
  getView(): { center: LngLat; zoom: number }
  /** 画面に見えている範囲 */
  getBounds(): Bounds | null
  /** 画面に見えている範囲に入っているか */
  contains(c: LngLat): boolean
  destroy(): void
}

export interface MapOptions {
  container: HTMLElement
  center: LngLat
  zoom: number
  onSpotClick(id: string): void
  onBlankClick(): void
  /** 長押し（PCでは右クリック）。新しいスポットを置く */
  onLongPress(c: LngLat): void
  onMoveEnd(): void
  /** Googleが地図をふつうに出せない。'key' はキーが使えず地図が出ない、'quota' は利用の上限に達して暗い（動かすことはできる） */
  onError(kind: 'key' | 'quota'): void
}

// 点の色。現在地の青い丸・Googleの店の印（橙・青・緑・灰）と見分けがつくよう、アプリのアイコンのハートの色にする
const SPOT = '#d62854'
// まだ登録していない場所のピン。Googleの店の印（薄い灰色）に紛れないよう、濃いグレーにする
const FRESH = '#5b6068'
const SPOT_HALO = 'rgba(214,40,84,.2)'
// スポットのピン（画びょう）。40×48 の中に描き、針の先（20,48）がその場所を指す
const HEAD = { x: 20, y: 15, r: 13.2 }
const FONT = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif'
// まとめ表示の設定は、512px のタイルを基準にした数え方（Googleの縮尺より1つ小さい）
const CLUSTER_MAX_ZOOM = 11
// 地図の外側に余分に描く幅（px）と、描く点の数の上限（スマホ・タブレットでは届かない。とても大きい画面で重くなりすぎないため）
const MARGIN = 256
const MAX_PIXELS = 32_000_000
const WORLD: [number, number, number, number] = [-180, -85, 180, 85]

interface Item { lng: number; lat: number; count: number; clusterId?: number; id?: string }
// この縮尺から、点を画びょうのピンに変える・ピンの上に名前の吹き出しを出す
const PIN_ZOOM = 12
const LABEL_ZOOM = 14
// 名前は長いと地図を隠すので、かっこ書きを除いて短く切る
const shortName = (s: string) => { const t = s.replace(/[（(【〔[].*?[）)】〕\]]/g, '').trim() || s.trim(); return [...t].length > 13 ? `${[...t].slice(0, 12).join('')}…` : t }

const toLatLng = (c: LngLat): google.maps.LatLngLiteral => ({ lng: c[0], lat: c[1] })
const clusterRadius = (n: number) => (n < 10 ? 15 : n < 100 ? 18 : n < 500 ? 22 : 26)
const lerp = (z: number, stops: [number, number][]) => {
  if (z <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    const [z1, v1] = stops[i], [z0, v0] = stops[i - 1]
    if (z <= z1) return v0 + ((z - z0) / (z1 - z0)) * (v1 - v0)
  }
  return stops[stops.length - 1][1]
}
// 点の大きさ。寄るほど大きくする
const dotRadius = (zoom: number) => lerp(zoom, [[5, 4.5], [9, 6.5], [12, 8.5]])
// ピンの倍率（元の絵は 40×48）。Googleの店の印（約20px）に埋もれないよう、ひと回り以上大きくする。
// 絵を使い回せるよう、0.05 きざみにそろえる
const pinScale = (zoom: number) => Math.round(lerp(zoom, [[12, 0.7], [13, 0.75], [14, 0.9], [17, 1.1]]) * 20) / 20
// 選んだスポットのピンは、まわりのピンよりはっきり大きくする
const PICKED = 1.35
// Googleの店・施設の印と名前は、登録スポットの引き立て役になるよう薄くする（道・駅・地名はそのまま）
const quietPoi = (dark: boolean): google.maps.MapTypeStyle[] => [
  { featureType: 'poi', elementType: 'labels.icon', stylers: [{ saturation: -100 }, { lightness: dark ? -35 : 45 }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: dark ? '#7d8086' : '#8d9299' }] },
]

export async function createMap(o: MapOptions): Promise<MapEngine> {
  const { Map } = await loadMapsLib()
  const offAuth = onAuthFailure(() => o.onError('key'))
  const map = new Map(o.container, {
    center: toLatLng(o.center),
    zoom: o.zoom,
    minZoom: 4,
    maxZoom: 20,
    disableDefaultUI: true,
    gestureHandling: 'greedy', // 1本指で地図を動かせるようにする
    clickableIcons: false,
    keyboardShortcuts: false,
    // 地図の色（明るい・暗い）は作るときにしか決められない。設定が変わったら、MapView が同じ位置で作り直す
    colorScheme: isDark() ? 'DARK' : 'LIGHT',
    styles: quietPoi(isDark()),
  })

  // キーの問題（.gm-err-container）のほか、1日の上限に達したときも、Googleは地図の中に知らせを出す。
  // 上限のときは、合図（gm_authFailure）も例外も無く、暗い地図の上に「正しく読み込まれませんでした」の窓が出るだけなので、
  // その窓のボタン（.dismissButton）で見分ける（2026-12-24 に、上限に達した実際の画面で確認）。
  // 暗くても地図は見えて動かせるので、検索窓と重なるこの窓は「OK」を押して閉じ、理由は画面側の小さなお知らせで出す
  let closed: Element | null = null
  const checkError = () => {
    if (o.container.querySelector('.gm-err-container')) o.onError('key')
    else {
      const ok = o.container.querySelector<HTMLElement>('.dismissButton')
      if (!ok || ok === closed) return
      closed = ok
      o.onError('quota')
      ok.click()
    }
  }
  const errorWatch = new MutationObserver(checkError)
  errorWatch.observe(o.container, { childList: true, subtree: true })

  // ---------- 点とまとめ表示 ----------
  let index = new Supercluster<{ id: string }>({ radius: 48, maxZoom: CLUSTER_MAX_ZOOM })
  index.load([])
  const cache = new globalThis.Map<number, Item[]>()
  let dotOf = new globalThis.Map<string, Dot>()
  const sprites = new globalThis.Map<string, HTMLCanvasElement>()
  const widths = new globalThis.Map<string, number>()
  let pin: LngLat | null = null
  let pinName = ''
  let pinGenre: string | undefined
  let pinFresh = false
  let me: LngLat | null = null
  // 描いた名前の場所（スポットの位置からのずれ）。名前を押しても、そのスポットを開けるようにする
  let named: { it: Item; x0: number; y0: number; x1: number; y1: number }[] = []

  const itemsAt = (zoom: number): Item[] => {
    const z = Math.max(0, Math.min(CLUSTER_MAX_ZOOM + 1, Math.floor(zoom) - 1))
    let items = cache.get(z)
    if (!items) {
      items = index.getClusters(WORLD, z).map((f) => {
        const [lng, lat] = f.geometry.coordinates
        const p = f.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; id?: string }
        return p.cluster ? { lng, lat, count: p.point_count!, clusterId: p.cluster_id } : { lng, lat, count: 1, id: p.id }
      })
      cache.set(z, items)
    }
    return items
  }

  // 画びょうの絵。影つきで毎回描くと重いので、ジャンルと大きさごとに1回だけ描いて使い回す
  const SPRITE_PAD = 6
  const sprite = (genre: string | undefined, k: number, ratio: number, fresh: boolean) => {
    const key = `${genre ?? ''}|${k}|${ratio}|${fresh}`
    let c = sprites.get(key)
    if (c) return c
    c = document.createElement('canvas')
    c.width = Math.ceil((40 * k + SPRITE_PAD * 2) * ratio)
    c.height = Math.ceil((48 * k + SPRITE_PAD * 2) * ratio)
    const g = c.getContext('2d')!
    g.scale(ratio, ratio)
    g.translate(SPRITE_PAD, SPRITE_PAD)
    g.scale(k, k)
    const needle = new Path2D('M20 26V46.5')
    const head = (radius: number) => { g.beginPath(); g.arc(HEAD.x, HEAD.y, radius, 0, Math.PI * 2) }
    g.lineCap = 'round'; g.lineJoin = 'round'
    // 白いふち（影つき）
    g.shadowColor = 'rgba(0,0,0,.42)'; g.shadowBlur = 3.5 * ratio; g.shadowOffsetY = 1.2 * ratio
    g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.stroke(needle)
    head(HEAD.r + 2.3); g.fillStyle = '#ffffff'; g.fill()
    g.shadowColor = 'transparent'
    // 針と、丸みのある頭
    g.strokeStyle = '#55565c'; g.lineWidth = 2.8; g.stroke(needle)
    const shade = g.createRadialGradient(15, 8, 1, HEAD.x, HEAD.y, HEAD.r + 1.8)
    const [light, base, deep] = fresh ? ['#8b9098', FRESH, '#43474d'] : ['#f2587f', SPOT, '#b81d45']
    shade.addColorStop(0, light); shade.addColorStop(0.6, base); shade.addColorStop(1, deep)
    head(HEAD.r); g.fillStyle = shade; g.fill()
    // ジャンルの絵（24×24）を、頭の中央に入れる
    g.translate(HEAD.x - 12 * 0.72, HEAD.y - 12 * 0.72)
    g.scale(0.72, 0.72)
    g.strokeStyle = '#ffffff'; g.lineWidth = 2.5
    g.stroke(new Path2D(genrePath(genre)))
    sprites.set(key, c)
    return c
  }
  const drawPin = (g: CanvasRenderingContext2D, x: number, y: number, genre: string | undefined, k: number, ratio: number, fresh = false) => {
    const c = sprite(genre, k, ratio, fresh)
    g.drawImage(c, x - 20 * k - SPRITE_PAD, y - 48 * k - SPRITE_PAD, c.width / ratio, c.height / ratio)
  }

  // 名前の吹き出し。(x, tip) が尻尾の先。動かしている間も毎回描くので、重いぼかしの影は使わない
  const BUBBLE = { h: 24, pad: 9, r: 8 }
  const tailX = (x: number, x0: number, w: number) => Math.max(x0 + BUBBLE.r + 5, Math.min(x0 + w - BUBBLE.r - 5, x))
  const drawBubble = (g: CanvasRenderingContext2D, b: { x: number; tip: number; x0: number; y0: number; w: number; h: number; text: string }, dark: boolean, edge = 1.5, fresh = false) => {
    const { x, tip, x0, y0, w, h, text } = b
    const r = BUBBLE.r, base = y0 + h, cx = tailX(x, x0, w)
    // 角の丸い四角と、下向きの尻尾を、ひと続きの線で描く
    const shape = new Path2D()
    shape.moveTo(x0 + r, y0)
    shape.lineTo(x0 + w - r, y0); shape.arcTo(x0 + w, y0, x0 + w, y0 + r, r)
    shape.lineTo(x0 + w, base - r); shape.arcTo(x0 + w, base, x0 + w - r, base, r)
    shape.lineTo(cx + 5, base); shape.lineTo(x, tip); shape.lineTo(cx - 5, base)
    shape.lineTo(x0 + r, base); shape.arcTo(x0, base, x0, base - r, r)
    shape.lineTo(x0, y0 + r); shape.arcTo(x0, y0, x0 + r, y0, r); shape.closePath()
    g.lineJoin = 'round'
    g.save()
    g.translate(0, 1)
    g.strokeStyle = 'rgba(0,0,0,.14)'; g.lineWidth = edge + 3; g.stroke(shape)
    g.restore()
    g.fillStyle = dark ? (fresh ? '#232428' : '#2a1a20') : '#ffffff'; g.fill(shape)
    g.strokeStyle = fresh ? (dark ? '#9aa0a8' : FRESH) : SPOT; g.lineWidth = edge; g.stroke(shape)
    g.fillStyle = fresh ? (dark ? '#e3e5e8' : '#3c4046') : dark ? '#ffb3c5' : '#a01038'
    g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(text, x0 + w / 2, y0 + h / 2 + 0.5)
  }

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;pointer-events:none'
  const overlay = new google.maps.OverlayView()

  const draw = () => {
    const proj = overlay.getProjection()
    if (!proj) return
    const w = o.container.clientWidth, h = o.container.clientHeight
    // 画面の左上が、重ねた層の座標でどこに当たるかを求め、周囲に余分に描く（動かしている間の欠け対策）
    const origin = proj.fromContainerPixelToLatLng(new google.maps.Point(0, 0))
    if (!origin) return
    const base = proj.fromLatLngToDivPixel(origin)!
    const mx = Math.min(w / 2, MARGIN), my = Math.min(h / 2, MARGIN)
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / ((w + mx * 2) * (h + my * 2))))
    // 大きさを入れ直すと、同じ大きさでも描く場所を作り直すので、変わったときだけにする
    const cw = Math.floor((w + mx * 2) * ratio), ch = Math.floor((h + my * 2) * ratio)
    const g = canvas.getContext('2d')!
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch }
    else { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch) }
    canvas.style.width = `${w + mx * 2}px`
    canvas.style.height = `${h + my * 2}px`
    canvas.style.left = `${base.x - mx}px`
    canvas.style.top = `${base.y - my}px`
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    const at = (lng: number, lat: number): [number, number] | null => {
      const p = proj.fromLatLngToDivPixel(new google.maps.LatLng(lat, lng))
      if (!p) return null
      const x = p.x - base.x + mx, y = p.y - base.y + my
      return x < -50 || y < -50 || x > w + mx * 2 + 50 || y > h + my * 2 + 50 ? null : [x, y]
    }
    const zoom = map.getZoom() ?? o.zoom
    const items = itemsAt(zoom)
    const r = dotRadius(zoom)

    // 1件ずつのスポット。引いた縮尺では点、寄ったら画びょうのピン（針の先がその場所を指す）。
    // 選んでいるスポットは、下で大きいピンとして描く
    const dark = isDark()
    const pins = zoom >= PIN_ZOOM
    const k = pinScale(zoom)
    const singles: { x: number; y: number; d: Dot; it: Item }[] = []
    let picked: Item | null = null
    named = []
    for (const it of items) {
      if (it.count > 1) continue
      const p = at(it.lng, it.lat)
      const d = dotOf.get(it.id!)
      if (!p || !d) continue
      if (pin && it.lng === pin[0] && it.lat === pin[1]) { picked = it; continue }
      singles.push({ x: p[0], y: p[1], d, it })
    }
    // 重なったときは、手前（南）のピンを上にする
    singles.sort((s, t) => s.y - t.y)
    g.lineWidth = 2
    g.strokeStyle = '#ffffff'
    g.fillStyle = SPOT
    for (const s of singles) {
      if (pins) drawPin(g, s.x, s.y, s.d.genre, k, ratio)
      else { g.beginPath(); g.arc(s.x, s.y, r, 0, Math.PI * 2); g.fill(); g.stroke() }
    }
    // 選んだスポットのピンと吹き出しの場所。まわりの名前が重ならないよう、先に決める
    const pickedAt = pin && at(pin[0], pin[1])
    const pickedK = Math.round(Math.max(k, 0.8) * PICKED * 20) / 20
    const pickedFont = `700 14px ${FONT}`
    let pickedBubble: Parameters<typeof drawBubble>[1] | null = null
    if (pickedAt && pinName) {
      g.font = pickedFont
      const text = shortName(pinName), w = g.measureText(text).width + 22, h = 28
      const tip = pickedAt[1] - (48 - HEAD.y + 15.5) * pickedK + 1
      pickedBubble = { x: pickedAt[0], tip, x0: pickedAt[0] - w / 2, y0: tip - 7 - h, w, h, text }
    }

    // 名前。まずピンの上に吹き出しを置き、入らないものは、空いていればピンの横か下に文字だけで出す。
    // どこにも入らないものは出さない（さらに寄ると出る）
    if (zoom >= LABEL_ZOOM) {
      g.font = `700 12.5px ${FONT}`
      const headR = 15.5 * k, headY = (48 - HEAD.y) * k, tall = 48 * k
      const over = (b: number[], c: number[]) => b[2] >= c[0] && b[0] <= c[2] && b[3] >= c[1] && b[1] <= c[3]
      const taken: number[][] = []
      if (pickedAt) taken.push([pickedAt[0] - 16 * pickedK, pickedAt[1] - 48 * pickedK, pickedAt[0] + 16 * pickedK, pickedAt[1]])
      if (pickedBubble) taken.push([pickedBubble.x0 - 2, pickedBubble.y0 - 2, pickedBubble.x0 + pickedBubble.w + 2, pickedBubble.y0 + pickedBubble.h + 2])
      const names = singles.map((s) => {
        const text = shortName(s.d.name)
        let tw = widths.get(text)
        if (tw == null) { tw = g.measureText(text).width; widths.set(text, tw) }
        return { s, text, tw }
      })
      // ほかのピンの頭（丸）に、吹き出しの四角や尻尾がかかるか
      const onHead = (own: number, x0: number, y0: number, x1: number, y1: number) => singles.some((s, n) => n !== own
        && Math.hypot(Math.max(x0, Math.min(x1, s.x)) - s.x, Math.max(y0, Math.min(y1, s.y - headY)) - (s.y - headY)) < headR + 1)
      // まわりが空いているものから置くと、混んだ所でも出せる名前が増える
      const crowd = singles.map((a) => singles.filter((b) => Math.abs(a.x - b.x) < 90 && Math.abs(a.y - b.y) < 45).length)
      const order = singles.map((_, n) => n).sort((m, n) => crowd[m] - crowd[n] || m - n)
      const bubbles: Parameters<typeof drawBubble>[1][] = []
      const rest = new Set<number>()
      for (const i of order) {
        const { s, text, tw } = names[i]
        const w = tw + BUBBLE.pad * 2, h = BUBBLE.h, tip = s.y - headY - headR + 1, lean = w / 2 - 14
        let done = false
        search: for (const len of [6, 16]) for (const shift of [0, lean / 2, -lean / 2, lean, -lean]) {
          const x0 = s.x + shift - w / 2, y0 = tip - len - h
          const b = [x0 - 2, y0 - 2, x0 + w + 2, y0 + h + 2]
          if (taken.some((c) => over(b, c)) || onHead(i, x0, y0, x0 + w, y0 + h)) continue
          // 尻尾が別のピンの上を通ると、どのピンの名前か分からなくなる
          const cx = tailX(s.x, x0, w)
          if (onHead(i, Math.min(cx, s.x) - 2, y0 + h, Math.max(cx, s.x) + 2, tip - 2)) continue
          taken.push(b)
          bubbles.push({ x: s.x, tip, x0, y0, w, h, text })
          named.push({ it: s.it, x0: x0 - s.x, y0: y0 - s.y, x1: x0 + w - s.x, y1: y0 + h - s.y })
          done = true
          break search
        }
        if (!done) rest.add(i)
      }
      // 針の横は空いているので、文字を置けるようにする
      for (const s of singles) taken.push([s.x - headR, s.y - tall + 4, s.x + headR, s.y - tall * 0.36])
      g.textBaseline = 'middle'
      g.lineJoin = 'round'
      g.lineWidth = 4
      g.strokeStyle = dark ? 'rgba(20,20,24,.92)' : 'rgba(255,255,255,.95)'
      g.fillStyle = dark ? '#ffb3c5' : '#9c1239'
      for (const i of order) {
        if (!rest.has(i)) continue
        const { s, text, tw } = names[i]
        // 右 → 左 → 下 の順に、空いているところへ置く。右と左は、画びょうの頭の高さにそろえる
        const cy = s.y - headY
        const spots: [number, number, CanvasTextAlign, number[]][] = [
          [s.x + headR + 5, cy, 'left', [s.x + headR + 2, cy - 9, s.x + headR + 7 + tw, cy + 9]],
          [s.x - headR - 5, cy, 'right', [s.x - headR - 7 - tw, cy - 9, s.x - headR - 2, cy + 9]],
          [s.x, s.y + 11, 'center', [s.x - tw / 2 - 2, s.y + 2, s.x + tw / 2 + 2, s.y + 20]],
        ]
        const ok = spots.find((c) => !taken.some((b) => over(c[3], b)))
        if (!ok) continue
        const b = ok[3]
        taken.push(b)
        named.push({ it: s.it, x0: b[0] - s.x, y0: b[1] - s.y, x1: b[2] - s.x, y1: b[3] - s.y })
        g.textAlign = ok[2]
        g.strokeText(text, ok[0], ok[1])
        g.fillText(text, ok[0], ok[1])
      }
      for (const b of bubbles) drawBubble(g, b, dark)
    }
    g.lineWidth = 1.5
    g.strokeStyle = '#ffffff'
    // 件数入りの丸
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (const it of items) {
      if (it.count <= 1) continue
      const p = at(it.lng, it.lat)
      if (!p) continue
      const cr = clusterRadius(it.count)
      g.beginPath(); g.arc(p[0], p[1], cr + 3, 0, Math.PI * 2); g.fillStyle = SPOT_HALO; g.fill()
      g.beginPath(); g.arc(p[0], p[1], cr, 0, Math.PI * 2); g.fillStyle = SPOT; g.fill(); g.stroke()
      g.fillStyle = '#ffffff'
      g.font = `600 ${it.count < 1000 ? 13 : 12}px ${FONT}`
      g.fillText(String(it.count), p[0], p[1] + 0.5)
    }
    // 現在地（青い丸）
    if (me) {
      const p = at(me[0], me[1])
      if (p) {
        g.beginPath(); g.arc(p[0], p[1], 14, 0, Math.PI * 2); g.fillStyle = 'rgba(0,122,255,.25)'; g.fill()
        g.beginPath(); g.arc(p[0], p[1], 7.5, 0, Math.PI * 2); g.fillStyle = '#007aff'; g.fill()
        g.lineWidth = 3; g.stroke(); g.lineWidth = 1.5
      }
    }
    // 選んだスポットのピン（先端がその場所を指す）と、その名前
    if (pickedAt) {
      drawPin(g, pickedAt[0], pickedAt[1], pinGenre, pickedK, ratio, pinFresh)
      if (pickedBubble) {
        g.font = pickedFont
        drawBubble(g, pickedBubble, dark, 2.5, pinFresh)
        const b = pickedBubble
        if (picked) named.push({ it: picked, x0: b.x0 - pickedAt[0], y0: b.y0 - pickedAt[1], x1: b.x0 + b.w - pickedAt[0], y1: b.y0 + b.h - pickedAt[1] })
      }
    }
  }

  overlay.onAdd = () => { overlay.getPanes()!.overlayLayer.appendChild(canvas) }
  overlay.draw = draw
  overlay.onRemove = () => { canvas.remove() }
  overlay.setMap(map)

  // 動かしている間も描き直す（1コマに1回まで）
  let frame = 0
  const redraw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw() }) }

  /** 押した位置にあるもの。名前はその枠の中、まとめの丸は丸の中、点は指で当てやすいよう、見た目より少し広く取る */
  const hit = (at: google.maps.LatLng): Item | null => {
    const proj = overlay.getProjection()
    if (!proj) return null
    const t = proj.fromLatLngToContainerPixel(at)
    if (!t) return null
    // 名前は、ほかのピンの頭には重ねていないので、先に見る（あとから描いたものが手前）
    for (let i = named.length - 1; i >= 0; i--) {
      const n = named[i]
      const p = proj.fromLatLngToContainerPixel(new google.maps.LatLng(n.it.lat, n.it.lng))
      if (p && t.x >= p.x + n.x0 && t.x <= p.x + n.x1 && t.y >= p.y + n.y0 && t.y <= p.y + n.y1) return n.it
    }
    let best: { it: Item; d: number } | null = null
    const zoom = map.getZoom() ?? o.zoom
    const pins = zoom >= PIN_ZOOM, k = pinScale(zoom)
    const near = pins ? 15.5 * k + 6 : 18
    for (const it of itemsAt(zoom)) {
      const p = proj.fromLatLngToContainerPixel(new google.maps.LatLng(it.lat, it.lng))
      if (!p) continue
      // ピンは先端が場所を指すので、押す的はその上の頭にする（先端の近くも、当たりにする）
      const d = it.count > 1 || !pins ? Math.hypot(p.x - t.x, p.y - t.y) : Math.min(Math.hypot(p.x - t.x, p.y - (48 - HEAD.y) * k - t.y), Math.hypot(p.x - t.x, p.y - t.y) + 8)
      if (d <= (it.count > 1 ? clusterRadius(it.count) + 4 : near) && (!best || d < best.d)) best = { it, d }
    }
    return best?.it ?? null
  }

  // ---------- 長押し ----------
  // Googleマップには長押しの合図が無いので、指を置いたまま動かさずに 0.6 秒で判定する。
  // 地図を動かしたり2本指にしたら取り消す。PCは右クリック。
  let pressTimer = 0
  let pressAt: { x: number; y: number } | null = null
  let longPressedAt = 0
  const cancelPress = () => { window.clearTimeout(pressTimer); pressAt = null }
  const fireLongPress = (c: google.maps.LatLng | null | undefined) => {
    if (!c || Date.now() - longPressedAt < 1000) return
    longPressedAt = Date.now()
    o.onLongPress([c.lng(), c.lat()])
  }
  const onTouchStart = (e: TouchEvent) => {
    cancelPress()
    if (e.touches.length !== 1) return
    const rect = o.container.getBoundingClientRect()
    const x = e.touches[0].clientX - rect.left, y = e.touches[0].clientY - rect.top
    pressAt = { x: e.touches[0].clientX, y: e.touches[0].clientY }
    pressTimer = window.setTimeout(() => {
      pressAt = null
      fireLongPress(overlay.getProjection()?.fromContainerPixelToLatLng(new google.maps.Point(x, y)))
    }, 600)
  }
  const onTouchMove = (e: TouchEvent) => {
    if (pressAt && (e.touches.length !== 1 || Math.hypot(e.touches[0].clientX - pressAt.x, e.touches[0].clientY - pressAt.y) > 8)) cancelPress()
  }
  o.container.addEventListener('touchstart', onTouchStart, { passive: true })
  o.container.addEventListener('touchmove', onTouchMove, { passive: true })
  o.container.addEventListener('touchend', cancelPress)
  o.container.addEventListener('touchcancel', cancelPress)

  // マウスがスポットや件数の丸の上に来たら、押せると分かるカーソルにする
  let hovering = false
  const listeners = [
    map.addListener('mousemove', (e: google.maps.MapMouseEvent) => {
      const on = !!e.latLng && !!hit(e.latLng)
      if (on === hovering) return
      hovering = on
      map.setOptions({ draggableCursor: on ? 'pointer' : null })
    }),
    map.addListener('bounds_changed', redraw),
    map.addListener('idle', () => { draw(); o.onMoveEnd() }),
    map.addListener('contextmenu', (e: google.maps.MapMouseEvent) => fireLongPress(e.latLng)),
    map.addListener('click', (e: google.maps.MapMouseEvent) => {
      // 長押しで指を離したときの「押した」は無視する
      if (!e.latLng || Date.now() - longPressedAt < 800) return
      const found = hit(e.latLng)
      if (!found) { o.onBlankClick(); return }
      if (found.id) { o.onSpotClick(found.id); return }
      // まとめ表示を押したら、ばらける縮尺まで寄る
      let zoom = (map.getZoom() ?? o.zoom) + 2
      try { zoom = index.getClusterExpansionZoom(found.clusterId!) + 1 } catch { /* 2段寄るだけにする */ }
      map.panTo({ lat: found.lat, lng: found.lng })
      map.setZoom(Math.min(zoom, 17))
    }),
  ]

  return {
    setDots: (dots) => {
      index = new Supercluster<{ id: string }>({ radius: 48, maxZoom: CLUSTER_MAX_ZOOM })
      dotOf = new globalThis.Map(dots.map((d) => [d.id, d]))
      index.load(dots.map((d) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lng, d.lat] }, properties: { id: d.id } })))
      cache.clear()
      draw()
    },
    select: (c, name = '', genre, fresh = false) => { pin = c; pinName = name; pinGenre = genre; pinFresh = fresh; draw() },
    setMe: (c) => { me = c; draw() },
    flyTo: (c, zoom, offsetY = 0) => {
      const cur = map.getZoom() ?? o.zoom
      const z = zoom ?? Math.max(cur, 14)
      if (Math.abs(z - cur) > 0.01) {
        map.moveCamera({ center: toLatLng(c), zoom: z })
        // 目的地を上へずらすには、地図の中心を同じ量だけ下へ動かす
        if (offsetY) map.panBy(0, -offsetY)
        return
      }
      // 縮尺を変えないときは、なめらかに動かす。目的地が「画面中央から offsetY だけずれた位置」に来るようにする
      const proj = overlay.getProjection()
      const p = proj?.fromLatLngToContainerPixel(new google.maps.LatLng(c[1], c[0]))
      const target = p ? proj!.fromContainerPixelToLatLng(new google.maps.Point(p.x, p.y - offsetY)) : null
      map.panTo(target ?? toLatLng(c))
    },
    setDesktop: (on) => map.setOptions({ zoomControl: on, zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_CENTER } }),
    fitTo: (pts, tight) => {
      if (!pts.length) return
      const b = new google.maps.LatLngBounds()
      pts.forEach((p) => b.extend(toLatLng(p)))
      // 上下の余白は、地図に重なる検索欄とボタンの分。パソコンでは重ならないので小さくする
      map.fitBounds(b, tight ? 60 : { top: 130, bottom: 90, left: 40, right: 40 })
      // 1件だけのときなどに寄りすぎないようにする
      google.maps.event.addListenerOnce(map, 'idle', () => { if ((map.getZoom() ?? 0) > 15) map.setZoom(15) })
    },
    getView: () => {
      const c = map.getCenter()
      return { center: c ? [c.lng(), c.lat()] : o.center, zoom: map.getZoom() ?? o.zoom }
    },
    getBounds: () => {
      const b = map.getBounds()?.toJSON()
      return b ? { west: b.west, south: b.south, east: b.east, north: b.north } : null
    },
    contains: (c) => map.getBounds()?.contains(toLatLng(c)) ?? false,
    destroy: () => {
      cancelPress()
      cancelAnimationFrame(frame)
      errorWatch.disconnect()
      offAuth()
      listeners.forEach((l) => l.remove())
      o.container.removeEventListener('touchstart', onTouchStart)
      o.container.removeEventListener('touchmove', onTouchMove)
      o.container.removeEventListener('touchend', cancelPress)
      o.container.removeEventListener('touchcancel', cancelPress)
      overlay.setMap(null)
      o.container.replaceChildren()
    },
  }
}
