// 外部マップへのリンクを端末に合わせて生成する。
// iOS（iPhone/iPad）= Appleマップ、それ以外（Android等）= Googleマップ。

const isIOS = (): boolean =>
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  // iPadOS 13+ は Mac を名乗るためタッチ有無で判定
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** 座標への経路を開くURL（iOS=Appleマップ / その他=Googleマップ） */
export function directionsUrl(lat: number, lng: number): string {
  return isIOS()
    ? `https://maps.apple.com/?daddr=${lat},${lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
}

/** 住所/名称への経路を開くURL（座標が無い場合） */
export function directionsUrlByQuery(query: string): string {
  const q = encodeURIComponent(query)
  return isIOS()
    ? `https://maps.apple.com/?daddr=${q}`
    : `https://www.google.com/maps/dir/?api=1&destination=${q}`
}

/**
 * その場所を、Googleマップで店名から探すURL。営業時間・写真・口コミ・閉店していないかを確かめるために使う。
 * 座標だけで開くと、店の情報の無いただのピンになるため、名前で、その場所の近くを探させる
 */
export function googleSearchUrl(lat: number, lng: number, name: string): string {
  return `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${lat},${lng},17z`
}

/** 地点を表示するURL（経路ではなく場所を開く。iOS=Appleマップ / その他=Googleマップ） */
export function placeUrl(lat: number, lng: number, label?: string): string {
  return isIOS()
    ? `https://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(label || '行きたいところ')}`
    : `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
}
