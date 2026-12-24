import { useMemo, useState } from 'react'
import type { Spot } from '../types'
import { REGIONS } from '../types'
import { findLayerMismatches, keepLayers, moveLayers, restoreLayers, type LayerMismatch } from '../lib/layerCheck'
import { PREF_NAMES } from '../lib/prefNames'
import { patchSpot, useSpots } from '../lib/store'
import { showToast } from '../lib/toast'
import { useBackClose } from '../lib/useBackClose'
import { useDialogFocus } from '../lib/useDialogFocus'
import ConfirmSheet from './ConfirmSheet'

type Done = 'moved' | 'kept' | 'pref'

const order = (region: string) => { const i = (REGIONS as readonly string[]).indexOf(region); return i < 0 ? 99 : i }
const btn = 'rounded-full px-3.5 h-9 text-sm font-medium'

/**
 * レイヤ（地方）と都道府県が合わないスポットを並べて、直し方を提案する。
 * ここで選ぶまで、何も書き換えない。「移す」はマイマップ用のKMLでの入り先も変えるので、その旨を先に伝える。
 * 開いたときの一覧を最後まで出しておき、選んだあとも「元に戻す」を押せるようにする。
 */
export default function LayerCheckSheet({ onClose }: { onClose: () => void }) {
  const spots = useSpots()
  // 開いたときの一覧（書き換える前の内容）。選んだものが途中で消えて、押し間違いを戻せなくならないように固定する
  const [initial] = useState<LayerMismatch[]>(() => findLayerMismatches())
  const [done, setDone] = useState<Record<string, Done>>({})
  const [fixing, setFixing] = useState<string | null>(null)
  const [bulk, setBulk] = useState<{ from: string; to: string; items: LayerMismatch[] } | null>(null)
  useBackClose(onClose)
  const box = useDialogFocus()

  const now = useMemo(() => new Map(spots.map((s) => [s.id, s])), [spots])
  const groups = useMemo(() => {
    const m = new Map<string, { from: string; to: string; items: LayerMismatch[] }>()
    for (const x of initial) {
      const key = `${x.spot.region}\n${x.suggested}`
      const g = m.get(key) ?? { from: x.spot.region, to: x.suggested, items: [] }
      g.items.push(x)
      m.set(key, g)
    }
    return [...m.values()].sort((a, b) => order(a.from) - order(b.from) || order(a.to) - order(b.to))
  }, [initial])
  const left = initial.filter((x) => !done[x.spot.id] && now.has(x.spot.id)).length
  const mark = (ids: string[], d: Done | null) => setDone((cur) => {
    const next = { ...cur }
    for (const id of ids) { if (d) next[id] = d; else delete next[id] }
    return next
  })

  const move = async (items: LayerMismatch[]) => {
    await moveLayers(items.map((x) => ({ spot: now.get(x.spot.id) ?? x.spot, suggested: x.suggested })))
    mark(items.map((x) => x.spot.id), 'moved')
  }
  const keep = async (x: LayerMismatch) => { await keepLayers([now.get(x.spot.id) ?? x.spot]); mark([x.spot.id], 'kept') }
  const undo = async (x: LayerMismatch) => { await restoreLayers([x.spot]); mark([x.spot.id], null) }
  const fixPref = async (x: LayerMismatch, pref: string) => {
    setFixing(null)
    if (pref === x.spot.pref) return
    await patchSpot(x.spot.id, { pref })
    mark([x.spot.id], 'pref')
  }

  const item = (x: LayerMismatch) => {
    const s: Spot = x.spot
    const cur = now.get(s.id)
    const d = done[s.id]
    return (
      <li key={s.id} className="px-4 py-3">
        <div className="font-semibold leading-snug break-words">{s.name}</div>
        <div className="text-xs text-ink-muted mt-0.5 line-clamp-2 break-words">
          {PREF_NAMES[s.pref ?? ''] ?? '不明'}{s.memo ? ` ・ ${s.memo.replace(/\n/g, ' ')}` : ''}
        </div>
        {!cur ? (
          <p className="mt-2 text-sm text-ink-muted">このスポットは消されました。</p>
        ) : d ? (
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-sm text-accent-greenText">
              {d === 'moved' ? `「${x.suggested}」へ移しました` : d === 'kept' ? `「${s.region}」のままにしました` : `都道府県を ${PREF_NAMES[cur.pref ?? ''] ?? '不明'} に直しました`}
            </p>
            <button onClick={() => void undo(x)} className={`${btn} shrink-0 border border-ink-line text-ink-muted`}>元に戻す</button>
          </div>
        ) : fixing === s.id ? (
          <label className="mt-2 block text-sm text-ink-muted">正しい都道府県
            <select
              autoFocus defaultValue={s.pref} onChange={(e) => void fixPref(x, e.target.value)} onBlur={() => setFixing(null)}
              className="mt-1 w-full rounded-xl bg-ink-card border border-ink-line px-3 py-2 text-base text-ink-text"
            >
              {Object.keys(PREF_NAMES).sort().map((p) => <option key={p} value={p}>{PREF_NAMES[p]}</option>)}
            </select>
          </label>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button onClick={() => void move([x])} className={`${btn} bg-accent-blue text-white`}>「{x.suggested}」へ移す</button>
            <button onClick={() => void keep(x)} className={`${btn} border border-ink-line`}>このまま</button>
            <button onClick={() => setFixing(s.id)} className="px-1 h-9 text-sm text-accent-blue">都道府県が違う</button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink flex flex-col" role="dialog" aria-modal="true" aria-label="レイヤの見直し" ref={box} tabIndex={-1}>
      <header className="shrink-0 px-4 pb-3 flex items-center justify-between gap-3 border-b border-ink-line bg-ink-soft" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <h2 className="text-lg font-semibold">レイヤの見直し</h2>
        <button onClick={onClose} className="rounded-full px-4 h-9 text-sm font-medium bg-ink-card">閉じる</button>
      </header>
      <div className="relative flex-1 min-h-0 overflow-y-auto" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 2.5rem)' }}>
        <div className="mx-auto max-w-lg lg:max-w-2xl">
          <p className="px-4 pt-4 text-sm leading-relaxed">
            都道府県から見て、いつもと違うレイヤ（地方）に入っているスポットです。
            {initial.length > 0 && <> 残り <b>{left.toLocaleString()}件</b>（全 {initial.length.toLocaleString()}件）。</>}
          </p>
          <p className="px-4 pt-2 text-xs text-ink-muted leading-relaxed">
            移すと、マイマップ用のKMLでも、移した先のレイヤに入ります。選ばなかったスポットは、KMLでも今のレイヤのままです。
          </p>
          {!initial.length && <p className="px-4 py-10 text-center text-ink-muted">レイヤと都道府県が合わないスポットはありません。</p>}
          {groups.map((g) => {
            const pending = g.items.filter((x) => !done[x.spot.id] && now.has(x.spot.id))
            return (
              <section key={`${g.from}\n${g.to}`} className="mt-5">
                <div className="px-4 mb-1.5 flex items-center justify-between gap-3 min-h-9">
                  <h3 className="text-sm font-semibold">
                    「{g.from}」 → 「{g.to}」<span className="ml-2 font-normal text-ink-muted">{g.items.length.toLocaleString()}件</span>
                  </h3>
                  {pending.length > 1 && (
                    <button onClick={() => setBulk({ from: g.from, to: g.to, items: pending })} className={`${btn} shrink-0 border border-accent-blue text-accent-blue`}>
                      {pending.length.toLocaleString()}件まとめて移す
                    </button>
                  )}
                </div>
                <ul className="bg-ink-soft border-y border-ink-line sm:border sm:rounded-2xl divide-y divide-ink-line">{g.items.map(item)}</ul>
              </section>
            )
          })}
        </div>
      </div>
      {bulk && (
        <ConfirmSheet
          title={`${bulk.items.length.toLocaleString()}件を「${bulk.to}」へ移しますか？`}
          message={`いま「${bulk.from}」のレイヤに入っている ${bulk.items.length.toLocaleString()}件です。マイマップ用のKMLでも「${bulk.to}」のレイヤに入ります。\nこの画面を開いている間は、1件ずつ元に戻せます。`}
          confirmLabel="移す"
          onCancel={() => setBulk(null)}
          onConfirm={() => { const b = bulk; setBulk(null); void move(b.items).then(() => showToast(`${b.items.length.toLocaleString()}件を「${b.to}」へ移しました`, 'success')) }}
        />
      )}
    </div>
  )
}
