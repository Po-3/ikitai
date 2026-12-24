import { useMemo, useState } from 'react'
import type { Spot } from '../types'
import { findDupGroups, joinMemos, keepGroup, mergeGroup, restoreGroup, type DupGroup } from '../lib/dupCheck'
import { fmtDist } from '../lib/geo'
import { PREF_NAMES } from '../lib/prefNames'
import { useSpots } from '../lib/store'
import { useBackClose } from '../lib/useBackClose'
import { useDialogFocus } from '../lib/useDialogFocus'

type Done = { kind: 'merged'; keepId: string; joined: boolean } | { kind: 'kept' }

const btn = 'rounded-full px-3.5 h-9 text-sm font-medium'
const fmtDate = (d?: string) => (d ? `${d.replace(/-/g, '.').replace(/\.0/g, '.')} 登録` : '')

/**
 * 同じ名前で、同じ場所（約100m以内）にあるスポットを並べて、1件にまとめるか、別のものとして残すかを選ぶ。
 * ここで選ぶまで、何も書き換えない。まとめるとマイマップ用のKMLでも1件になるので、その旨を先に伝える。
 * 開いたときの一覧を最後まで出しておき、選んだあとも「元に戻す」を押せるようにする。
 */
export default function DupCheckSheet({ onClose }: { onClose: () => void }) {
  const spots = useSpots()
  // 開いたときの一覧（書き換える前の内容）。選んだものが途中で消えて、押し間違いを戻せなくならないように固定する
  const [initial] = useState<DupGroup[]>(() => findDupGroups())
  const [done, setDone] = useState<Record<string, Done>>({})
  const [busy, setBusy] = useState(false)
  useBackClose(onClose)
  const box = useDialogFocus()

  const now = useMemo(() => new Set(spots.map((s) => s.id)), [spots])
  const left = initial.filter((g) => !done[g.id]).length
  const mark = (id: string, d: Done | null) => setDone((cur) => {
    const next = { ...cur }
    if (d) next[id] = d; else delete next[id]
    return next
  })
  const run = async (fn: () => Promise<void>) => { if (busy) return; setBusy(true); try { await fn() } finally { setBusy(false) } }

  const merge = (g: DupGroup, keepId: string, joined = false) => run(async () => {
    await mergeGroup(g.spots, keepId, joined ? joinMemos(g.spots) : undefined)
    mark(g.id, { kind: 'merged', keepId, joined })
  })
  const keep = (g: DupGroup) => run(async () => { await keepGroup(g.spots); mark(g.id, { kind: 'kept' }) })
  const undo = (g: DupGroup) => run(async () => { await restoreGroup(g.spots); mark(g.id, null) })

  const meta = (s: Spot) => [`「${s.region}」`, PREF_NAMES[s.pref ?? ''], fmtDate(s.addedAt), s.origin === 'app' ? 'アプリで登録' : ''].filter(Boolean).join(' ・ ')

  const group = (g: DupGroup) => {
    const d = done[g.id]
    const gone = g.spots.some((s) => !now.has(s.id)) && !d
    const n = g.spots.length
    return (
      <li key={g.id} className="px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-semibold leading-snug break-words">{g.spots[0].name}</div>
          <div className="shrink-0 text-xs text-ink-muted">{n}件 ・ {g.spread > 0 ? `${fmtDist(g.spread)}離れている` : '位置も同じ'}</div>
        </div>
        {g.identical ? (
          <div className="mt-1 text-xs text-ink-muted break-words">
            <div>{meta(g.spots[0])}</div>
            {g.spots[0].memo && <p className="mt-1 whitespace-pre-line line-clamp-4">{g.spots[0].memo}</p>}
            <p className="mt-1">メモとレイヤも、{n}件とも同じです。</p>
          </div>
        ) : (
          <ol className="mt-2 space-y-2">
            {g.spots.map((s, i) => (
              <li key={s.id} className="rounded-xl border border-ink-line bg-ink-card px-3 py-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 text-xs text-ink-muted break-words">
                    <div className="font-medium text-ink-text">{i + 1}つ目 ・ {meta(s)}</div>
                    <p className="mt-1 whitespace-pre-line line-clamp-6">{s.memo || '（メモなし）'}</p>
                  </div>
                  {!d && !gone && (
                    <button onClick={() => void merge(g, s.id)} disabled={busy} className={`${btn} shrink-0 border border-accent-blue text-accent-blue`}>これを残す</button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
        {gone ? (
          <p className="mt-2 text-sm text-ink-muted">この組のスポットは、すでに消されています。</p>
        ) : d ? (
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-sm text-accent-greenText">
              {d.kind === 'kept' ? `${n}件とも残しました`
                : d.joined ? 'メモをつなげて、1件にまとめました'
                : g.identical ? '1件にまとめました'
                : `${g.spots.findIndex((s) => s.id === d.keepId) + 1}つ目を残して、1件にまとめました`}
            </p>
            <button onClick={() => void undo(g)} disabled={busy} className={`${btn} shrink-0 border border-ink-line text-ink-muted`}>元に戻す</button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {g.identical
              ? <button onClick={() => void merge(g, g.spots[0].id)} disabled={busy} className={`${btn} bg-accent-blue text-white`}>1件にまとめる</button>
              : g.spots.some((s) => s.memo.trim() !== g.spots[0].memo.trim()) && (
                <button onClick={() => void merge(g, g.spots[0].id, true)} disabled={busy} className={`${btn} bg-accent-blue text-white`}>メモをつなげて1件にする</button>
              )}
            <button onClick={() => void keep(g)} disabled={busy} className={`${btn} border border-ink-line`}>{n === 2 ? 'どちらも残す' : 'すべて残す'}</button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink flex flex-col" role="dialog" aria-modal="true" aria-label="同じスポットの見直し" ref={box} tabIndex={-1}>
      <header className="shrink-0 px-4 pb-3 flex items-center justify-between gap-3 border-b border-ink-line bg-ink-soft" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <h2 className="text-lg font-semibold">同じスポットの見直し</h2>
        <button onClick={onClose} className="rounded-full px-4 h-9 text-sm font-medium bg-ink-card">閉じる</button>
      </header>
      <div className="relative flex-1 min-h-0 overflow-y-auto" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 2.5rem)' }}>
        <div className="mx-auto max-w-lg lg:max-w-2xl">
          <p className="px-4 pt-4 text-sm leading-relaxed">
            同じ名前で、同じ場所（約100m以内）に登録されているスポットです。
            {initial.length > 0 && <> 残り <b>{left.toLocaleString()}組</b>（全 {initial.length.toLocaleString()}組）。</>}
          </p>
          <p className="px-4 pt-2 text-xs text-ink-muted leading-relaxed">
            まとめると、残さなかったほうは消え、マイマップ用のKMLでも1件になります。マイマップのKMLを読み込み直しても、まとめたピンは戻りません。選ばなかった組は、KMLでも今のままです。この画面を開いている間は、1組ずつ元に戻せます。
          </p>
          {!initial.length && <p className="px-4 py-10 text-center text-ink-muted">同じ名前・同じ場所のスポットはありません。</p>}
          {initial.length > 0 && (
            <ul className="mt-4 bg-ink-soft border-y border-ink-line sm:border sm:rounded-2xl divide-y divide-ink-line">{initial.map(group)}</ul>
          )}
        </div>
      </div>
    </div>
  )
}
