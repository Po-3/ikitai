import { useEffect, useMemo, useRef } from 'react'
import type { Spot } from '../types'
import { GENRES, REGIONS } from '../types'
import { replaceDraft } from '../lib/discard'
import { distSq, fmtDist } from '../lib/geo'
import { layerOfPref } from '../lib/layerCheck'
import { fmtDate, guessGenre, today } from '../lib/memoParse'
import { findDuplicate, findRegistered } from '../lib/placeSearch'
import { isPrefLookupOn, runPrefLookup } from '../lib/pref'
import { PREF_NAMES } from '../lib/prefNames'
import { getSpots, newId, saveSpot, useSpots } from '../lib/store'
import { showToast } from '../lib/toast'
import { select } from '../lib/ui'
import { useBackClose } from '../lib/useBackClose'
import { useBottomSheetDrag } from '../lib/useBottomSheetDrag'
import { useDialogFocus } from '../lib/useDialogFocus'
import { useKeyboardBox } from '../lib/useKeyboardBox'

const field = 'w-full rounded-xl bg-ink-card border border-ink-line px-3 py-2 text-base outline-none'

/** 地方の初期値。都道府県が分かっていればそこから、分からなければいちばん近い登録済みスポットから決める
 *  （地方の境界データを持たずに済ませる）。どの県をどのレイヤに入れるかは、マイマップでの本人の分け方に合わせる。
 *  登録画面で変えられる */
function guessRegion(at: { lat: number; lng: number; pref?: string }): string {
  const byPref = layerOfPref(at.pref)
  if (byPref) return byPref
  let best: Spot | null = null, bd = Infinity
  for (const s of getSpots()) { const d = distSq(at, s); if (d < bd) { bd = d; best = s } }
  // 近くのスポットが例外的なレイヤに入っていることがあるので、その県の多数派に合わせる
  return layerOfPref(best?.pref) ?? best?.region ?? '関東'
}

/** 登録する場所。検索の候補から来たときは、名前・住所・都道府県・ジャンルが入っている。
 *  長押しで来たときも、検索窓に言葉があれば名前に入っている */
export interface AddTarget { lat: number; lng: number; name?: string; address?: string; pref?: string; genre?: string }

/** 登録画面に書いた内容。画面を閉じても残せるよう、地図の画面（MapView）が持つ */
export interface AddDraft { name: string; memo: string; genre: string; region: string; pref: string }

/** 登録画面を開く前の、最初の内容。
 *  メモの先頭には、今日の日付を入れておく（マイマップでの書き方「2026.12.24どこで知ったか…」に合わせる）。
 *  都道府県は、候補から来たときは入っている。空なら、登録したあとに座標から調べる */
export const newDraft = (at: AddTarget): AddDraft => ({
  name: at.name ?? '', memo: fmtDate(today()), genre: at.genre ?? '', region: guessRegion(at), pref: at.pref ?? '',
})

/** 新しいスポットを登録する。地図を長押しした場所か、店名検索で選んだ場所 */
export default function AddSpotSheet({ at, draft, onChange, onCollapse, onClose, onSaved, panel }: {
  at: AddTarget
  draft: AddDraft
  onChange: (patch: Partial<AddDraft>) => void
  /** 書いた内容を残したまま、小さいカードに戻す（周辺の地図を見られるように） */
  onCollapse: () => void
  /** 登録をやめる・登録し終えた */
  onClose: () => void
  onSaved?: (s: Spot) => void
  /** パソコン用: 画面の下からではなく、地図の横の一覧の場所に出す（地図と、押した場所のピンを隠さない） */
  panel?: boolean
}) {
  const { name, memo, genre, region, pref } = draft
  const nameInput = useRef<HTMLInputElement>(null)
  const memoInput = useRef<HTMLTextAreaElement>(null)
  const spots = useSpots()
  // 二重登録の見張り。名前も場所も同じものが登録済みなら、登録させない（名前を変えれば登録できる）。
  // 近くに似た名前があるだけなら、知らせるにとどめる
  const dup = useMemo(() => findDuplicate({ name, lat: at.lat, lng: at.lng }, spots), [name, at.lat, at.lng, spots])
  const similar = useMemo(() => (dup ? undefined : findRegistered({ name, lat: at.lat, lng: at.lng }, spots)), [dup, name, at.lat, at.lng, spots])
  // 登録済みのほうを見に行く。書いた内容は残り、見終わって閉じるとカードに戻る
  const openSpot = (id: string) => { onCollapse(); select(id) }
  const drag = useBottomSheetDrag(onCollapse)
  useBackClose(onCollapse)
  const box = useDialogFocus()
  const kb = useKeyboardBox(!panel)
  // 名前が入っていればメモの末尾（日付のすぐ後ろ）から、無ければ名前から書き始められるようにする
  useEffect(() => {
    if (!at.name) { nameInput.current?.focus(); return }
    const el = memoInput.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // 続けて2回押しても、2件登録しない
  const saving = useRef(false)
  const save = async () => {
    if (saving.current) return
    const n = name.trim()
    if (!n) { showToast('名前を入れてください', 'error'); return }
    if (dup) { showToast('同じ名前のスポットが、この場所にもう登録されています', 'error'); return }
    const id = newId()
    const spot: Spot = {
      id, name: n, lat: Number(at.lat.toFixed(6)), lng: Number(at.lng.toFixed(6)), region,
      memo: memo.trim(), addedAt: today(), ...(pref ? { pref } : {}),
      genre: genre || guessGenre(n), origin: 'app', seq: Date.now(), updatedAt: Date.now(),
    }
    saving.current = true
    try { await saveSpot(spot) } catch { saving.current = false; showToast('保存できませんでした。もう一度お試しください', 'error'); return }
    showToast('登録しました', 'success')
    onSaved?.(spot)
    onClose()
    select(id)
    void runPrefLookup()
  }

  return (
    <div className={panel ? 'absolute inset-0 z-30 flex flex-col bg-ink-soft' : 'fixed inset-0 z-50 bg-black/40 flex items-end'} onClick={panel ? undefined : onCollapse} role="dialog" aria-modal={!panel} aria-label={at.address ? 'この場所を登録' : 'ここを登録'} ref={box} tabIndex={-1} style={kb}>
      <div
        ref={panel ? undefined : drag.sheetRef}
        className={panel ? 'w-full h-full flex flex-col' : `w-full ${kb.height != null ? 'max-h-full' : 'max-h-[88%]'} flex flex-col bg-ink-soft rounded-t-3xl mx-auto max-w-lg`}
        style={panel ? undefined : { transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        {!panel && (
          <div className="pt-3 pb-2 touch-none cursor-grab active:cursor-grabbing shrink-0" {...drag.handleProps}>
            <div className="w-10 h-1 bg-ink-line rounded-full mx-auto" />
          </div>
        )}
        <div className={`min-h-0 overflow-y-auto px-5 pb-3 space-y-3 ${panel ? 'pt-4' : ''}`}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{at.address ? 'この場所を登録' : 'ここを登録'}</h2>
            <button onClick={onCollapse} className="hit shrink-0 h-9 px-3 -mr-1 rounded-full bg-ink-card text-sm whitespace-nowrap font-medium text-accent-blue flex items-center gap-1 hover:bg-ink-line">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              {panel ? '一覧へ戻る' : '地図を見る'}
            </button>
          </div>
          {at.address && <p className="text-sm text-ink-muted -mt-2 break-words">{at.address}</p>}
          <label className="block text-sm text-ink-muted">名前
            <input ref={nameInput} value={name} onChange={(e) => onChange({ name: e.target.value })} placeholder="お店や場所の名前" className={`${field} mt-1 text-ink-text`} />
          </label>
          {dup && (
            <div role="alert" className="rounded-xl border border-warn-line bg-warn-bg text-warn-text px-3 py-2.5 text-sm leading-relaxed">
              <p className="font-semibold">もう登録されています</p>
              <p className="mt-0.5">同じ名前のスポット「{dup.name}」が、この場所に登録済みです。別のスポットなら、名前を変えると登録できます。</p>
              <button onClick={() => openSpot(dup.id)} className="mt-2 rounded-full px-4 h-11 text-sm font-medium bg-warn-solid text-white">登録済みのスポットを開く</button>
            </div>
          )}
          {similar && (
            <div className="rounded-xl border border-ink-line bg-ink-card px-3 py-2.5 text-sm leading-relaxed">
              <p>近くに、似た名前のスポットが登録済みです。別のスポットなら、このまま登録できます。</p>
              <button onClick={() => openSpot(similar.id)} className="mt-1 min-h-11 text-left text-accent-blue font-medium break-words">
                {similar.name}（{fmtDist(distSq(at, similar))}先）を開く
              </button>
            </div>
          )}
          <label className="block text-sm text-ink-muted">メモ
            <textarea ref={memoInput} value={memo} onChange={(e) => onChange({ memo: e.target.value })} rows={4} placeholder="どこで知ったか、何が気になったか" className={`${field} mt-1 text-ink-text leading-relaxed`} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm text-ink-muted">地方（レイヤ）
              <select value={region} onChange={(e) => onChange({ region: e.target.value })} className={`${field} mt-1 text-ink-text`}>
                {/* マイマップに、地方とは別の名前のレイヤがあれば、それも選べるようにする */}
                {[...new Set([...REGIONS, ...spots.map((s) => s.region), region])].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="block text-sm text-ink-muted">都道府県
              <select
                value={pref}
                onChange={(e) => { const r = layerOfPref(e.target.value); onChange({ pref: e.target.value, ...(r ? { region: r } : {}) }) }}
                className={`${field} mt-1 text-ink-text`}
              >
                <option value="">{isPrefLookupOn() ? '登録後に調べる' : '未設定'}</option>
                {Object.keys(PREF_NAMES).sort().map((p) => <option key={p} value={p}>{PREF_NAMES[p]}</option>)}
              </select>
            </label>
            <label className="block text-sm text-ink-muted">ジャンル
              <select value={genre} onChange={(e) => onChange({ genre: e.target.value })} className={`${field} mt-1 text-ink-text`}>
                <option value="">名前から決める</option>
                {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className={panel ? 'shrink-0 px-5 pt-2 pb-4' : 'shrink-0 px-5 pt-2 safe-b'}>
          <div className={`grid grid-cols-2 gap-2 ${panel ? '' : 'pb-4'}`}>
            <button onClick={() => replaceDraft(onClose)} className="rounded-xl py-3 font-medium text-ink-muted border border-ink-line">やめる</button>
            <button onClick={() => void save()} disabled={!!dup} className="rounded-xl py-3 font-medium text-white bg-accent-blue disabled:opacity-40">登録</button>
          </div>
        </div>
      </div>
    </div>
  )
}
