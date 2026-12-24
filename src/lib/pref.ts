import { useSyncExternalStore } from 'react'
import type { Spot } from '../types'
import { getSpot, getSpots, savePrefs } from './store'

// 都道府県の判定。マイマップには地方（レイヤ）しか無いので、座標から調べる。
// 国土地理院の「逆ジオコーダ」に緯度・経度だけを送り、市区町村コードの先頭2桁を都道府県として使う。
// 名前やメモは送らない。送ってよいかは利用者が決める（設定の「都道府県を自動で調べる」）。
// https://maps.gsi.go.jp/development/ichiran.html （地理院地図の技術情報）

const KEY = 'ik-pref-lookup'
export const isPrefLookupOn = (): boolean => { try { return localStorage.getItem(KEY) === 'on' } catch { return false } }
export const hasAnsweredPrefLookup = (): boolean => { try { return localStorage.getItem(KEY) != null } catch { return true } }
export function setPrefLookup(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* 保存できなくても、この起動中は効く */ }
  enabled = on
  emit()
  if (on) void runPrefLookup()
}

let enabled = isPrefLookupOn()
let running = false
// 調べている最中に、もう一度頼まれたか（調べている間に登録したスポットを、取り残さないため）
let again = false
let done = 0
let total = 0
const listeners = new Set<() => void>()
const emit = () => { snap = { enabled, running, done, total }; listeners.forEach((l) => l()) }
let snap = { enabled, running, done, total }
export const usePrefLookup = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => snap)

// 海の上・橋・桟橋などは、その地点では結果が空になる。そのときは近くの陸地で調べ直す（下の lookup）。
// この調べ直しを入れる前に「不明」になったスポットは、一度だけやり直す
const NEAR_KEY = 'ik-pref-near'
const retryUnknown = (): boolean => { try { return localStorage.getItem(NEAR_KEY) !== '1' } catch { return false } }
const isPending = (s: Spot) => !s.pref || (s.pref === '00' && retryUnknown())

export const pendingPrefCount = () => getSpots().filter(isPending).length

async function ask(lat: number, lng: number): Promise<string | null> {
  const url = `https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(String(res.status))
  const json = (await res.json()) as { results?: { muniCd?: string } }
  const code = json.results?.muniCd
  return code ? code.padStart(5, '0').slice(0, 2) : null
}

// 調べ直すときの、元の地点からの距離（km）。近い輪から順に、8方向を調べる
const RINGS = [0.3, 1, 3, 8]

async function lookup(s: Spot): Promise<string | null> {
  const here = await ask(s.lat, s.lng)
  if (here) return here
  for (const km of RINGS) {
    const dLat = km / 111.32
    const dLng = dLat / Math.cos((s.lat * Math.PI) / 180)
    const votes = new Map<string, number>()
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      const code = await ask(s.lat + dLat * Math.sin(a), s.lng + dLng * Math.cos(a))
      if (code) votes.set(code, (votes.get(code) ?? 0) + 1)
      await new Promise((r) => setTimeout(r, 120))
    }
    // その輪でいちばん多かった都道府県にする（県境の橋などは、陸地が多く当たった側になる）
    if (votes.size) return [...votes].sort((a, b) => b[1] - a[1])[0][0]
  }
  // 8km以内に陸地が無い・国外。'00'（不明）として、何度も問い合わせないようにする
  return '00'
}

/** まだ都道府県が入っていないスポットを順に調べる。相手のサーバーに負担をかけないよう、同時に2件まで */
export async function runPrefLookup() {
  if (running) { again = true; return }
  if (!enabled || !navigator.onLine) return
  again = false
  const queue = getSpots().filter(isPending)
  if (!queue.length) return
  running = true; done = 0; total = queue.length
  emit()
  let failures = 0
  let found = new Map<string, string>()
  const flush = async () => { const f = found; found = new Map(); await savePrefs(f) }
  const worker = async () => {
    while (queue.length && enabled && failures < 8) {
      const s = queue.shift()!
      try {
        const pref = await lookup(s)
        // 調べている間に場所が変わったものは、次の回に調べ直す
        const cur = getSpot(s.id)
        if (cur && pref && cur.lat === s.lat && cur.lng === s.lng) found.set(s.id, pref)
        failures = 0
      } catch { failures++ }
      done++
      if (found.size >= 25) await flush()
      if (done % 5 === 0) emit()
      await new Promise((r) => setTimeout(r, 120))
    }
  }
  try {
    await Promise.all([worker(), worker()])
    await flush()
  } catch { failures = 8 /* 保存できなかった。次に開いたときに調べ直す */ }
  // 最後まで調べ終えたら、「不明」のやり直しは済んだことにする
  if (!queue.length && failures < 8) { try { localStorage.setItem(NEAR_KEY, '1') } catch { /* 保存できなくても動く */ } }
  running = false
  emit()
  if (again && failures < 8) void runPrefLookup()
}
