import Supercluster from 'supercluster'
import { loadMapsLib, onAuthFailure } from './google'
import { isDark } from './theme'

// 地図（Googleマップ）。スポットは数千件あるので、1件ずつ部品を置かずに、地図の上へ重ねた
// 1枚のキャンバスにまとめて描く（マンホールのアプリのGoogle表示と同じ方式）。
// 引いた縮尺では、近いスポットを件数入りの丸にまとめる。
// 縮尺（zoom）の数値は、すべてGoogleマップの数え方。

export type LngLat = [number, number]
export interface Dot { id: string; lng: number; lat: number }
export interface Bounds { west: number; south: number; east: number; north: number }

export interface MapEngine {
  setDots(dots: Dot[]): void
  /** 選んだスポットにピンを立てる。null で外す */
  select(c: LngLat | null): void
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
  /** キーが使えない・利用の上限に達したなどで、Googleが地図を出せなくなった */
  onError(): void
}

const BLUE = '#0a68cd'
const PIN = 'M17 41C17 41 31 27.5 31 16A14 14 0 1 0 3 16C3 27.5 17 41 17 41Z'
const FONT = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif'
// まとめ表示の設定は、512px のタイルを基準にした数え方（Googleの縮尺より1つ小さい）
const CLUSTER_MAX_ZOOM = 11
const WORLD: [number, number, number, number] = [-180, -85, 180, 85]

interface Item { lng: number; lat: number; count: number; clusterId?: number; id?: string }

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
const dotRadius = (zoom: number) => lerp(zoom, [[5, 4.5], [9, 6], [13, 7.5], [17, 9]])

export async function createMap(o: MapOptions): Promise<MapEngine> {
  const { Map } = await loadMapsLib()
  const offAuth = onAuthFailure(o.onError)
  const map = new Map(o.container, {
    center: toLatLng(o.center),
    zoom: o.zoom,
    minZoom: 4,
    maxZoom: 20,
    disableDefaultUI: true,
    gestureHandling: 'greedy', // 1本指で地図を動かせるようにする
    clickableIcons: false,
    keyboardShortcuts: false,
    // 地図の色（明るい・暗い）は作るときにしか決められない。設定を変えたあとは、開き直すと反映される
    colorScheme: isDark() ? 'DARK' : 'LIGHT',
  })

  // 利用の上限などでGoogleが地図の中にエラー表示を出したときも、読み込めない扱いにする
  const checkError = () => { if (o.container.querySelector('.gm-err-container')) o.onError() }
  const errorWatch = new MutationObserver(checkError)
  errorWatch.observe(o.container, { childList: true, subtree: true })

  // ---------- 点とまとめ表示 ----------
  let index = new Supercluster<{ id: string }>({ radius: 48, maxZoom: CLUSTER_MAX_ZOOM })
  index.load([])
  const cache = new globalThis.Map<number, Item[]>()
  let pin: LngLat | null = null
  let me: LngLat | null = null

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

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;pointer-events:none'
  const overlay = new google.maps.OverlayView()

  const draw = () => {
    const proj = overlay.getProjection()
    if (!proj) return
    const w = o.container.clientWidth, h = o.container.clientHeight
    // 画面の左上が、重ねた層の座標でどこに当たるかを求め、周囲に半画面ぶん余分に描く（動かしている間の欠け対策）
    const origin = proj.fromContainerPixelToLatLng(new google.maps.Point(0, 0))
    if (!origin) return
    const base = proj.fromLatLngToDivPixel(origin)!
    const mx = w / 2, my = h / 2
    const ratio = window.devicePixelRatio || 1
    canvas.width = (w + mx * 2) * ratio
    canvas.height = (h + my * 2) * ratio
    canvas.style.width = `${w + mx * 2}px`
    canvas.style.height = `${h + my * 2}px`
    canvas.style.left = `${base.x - mx}px`
    canvas.style.top = `${base.y - my}px`
    const g = canvas.getContext('2d')!
    g.scale(ratio, ratio)
    const at = (lng: number, lat: number): [number, number] | null => {
      const p = proj.fromLatLngToDivPixel(new google.maps.LatLng(lat, lng))
      if (!p) return null
      const x = p.x - base.x + mx, y = p.y - base.y + my
      return x < -50 || y < -50 || x > w + mx * 2 + 50 || y > h + my * 2 + 50 ? null : [x, y]
    }
    const zoom = map.getZoom() ?? o.zoom
    const items = itemsAt(zoom)
    const r = dotRadius(zoom)

    // 点（1件）
    g.lineWidth = 1.5
    g.strokeStyle = '#ffffff'
    g.fillStyle = BLUE
    for (const it of items) {
      if (it.count > 1) continue
      const p = at(it.lng, it.lat)
      if (!p) continue
      g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill(); g.stroke()
    }
    // 件数入りの丸
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (const it of items) {
      if (it.count <= 1) continue
      const p = at(it.lng, it.lat)
      if (!p) continue
      const cr = clusterRadius(it.count)
      g.beginPath(); g.arc(p[0], p[1], cr + 3, 0, Math.PI * 2); g.fillStyle = 'rgba(10,104,205,.22)'; g.fill()
      g.beginPath(); g.arc(p[0], p[1], cr, 0, Math.PI * 2); g.fillStyle = BLUE; g.fill(); g.stroke()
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
    // 選んだスポットのピン（先端がその場所を指す）
    if (pin) {
      const p = at(pin[0], pin[1])
      if (p) {
        g.save()
        g.translate(p[0] - 17, p[1] - 41)
        g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 4; g.shadowOffsetY = 2
        const path = new Path2D(PIN)
        g.fillStyle = '#e5484d'; g.fill(path)
        g.shadowColor = 'transparent'
        g.lineWidth = 2.5; g.stroke(path)
        g.beginPath(); g.arc(17, 16, 5, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill()
        g.restore()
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

  /** 押した位置にあるもの。まとめの丸は丸の中、点は指で当てやすいよう周囲18pxまで */
  const hit = (at: google.maps.LatLng): Item | null => {
    const proj = overlay.getProjection()
    if (!proj) return null
    const t = proj.fromLatLngToContainerPixel(at)
    if (!t) return null
    let best: { it: Item; d: number } | null = null
    for (const it of itemsAt(map.getZoom() ?? o.zoom)) {
      const p = proj.fromLatLngToContainerPixel(new google.maps.LatLng(it.lat, it.lng))
      if (!p) continue
      const d = Math.hypot(p.x - t.x, p.y - t.y)
      if (d <= (it.count > 1 ? clusterRadius(it.count) + 4 : 18) && (!best || d < best.d)) best = { it, d }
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
      index.load(dots.map((d) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lng, d.lat] }, properties: { id: d.id } })))
      cache.clear()
      draw()
    },
    select: (c) => { pin = c; draw() },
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
