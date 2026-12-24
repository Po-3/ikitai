// 近さの比較と目安の距離表示（直線距離）。
export const distSq = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const dx = (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)
  const dy = a.lat - b.lat
  return dx * dx + dy * dy
}
// distSq（度の二乗）→ 表示用距離。1度 ≒ 111.32km の近似（目安の表示用）
export const fmtDist = (dSq: number) => fmtKm(Math.sqrt(dSq) * 111.32)
export const fmtKm = (km: number) => {
  if (km < 1) return `${Math.round(km * 1000)}m`
  return km < 10 ? `${km.toFixed(1)}km` : `${Math.round(km)}km`
}
