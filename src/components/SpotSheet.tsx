import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Spot } from '../types'
import { GENRES, REGIONS } from '../types'
import { distSq, fmtDist } from '../lib/geo'
import { directionsUrl, placeUrl } from '../lib/mapLink'
import { fmtDate } from '../lib/memoParse'
import { regionPatch } from '../lib/layerCheck'
import { PREF_NAMES } from '../lib/prefNames'
import { patchSpot, removeSpots, useMe } from '../lib/store'
import { showToast } from '../lib/toast'
import { showOnMap } from '../lib/ui'
import { useBackClose } from '../lib/useBackClose'
import { hasMouse } from '../lib/useWide'
import { useBottomSheetDrag } from '../lib/useBottomSheetDrag'
import { useDialogFocus } from '../lib/useDialogFocus'
import ConfirmSheet from './ConfirmSheet'

/** メモの中のURLを、押せるリンクにする */
function Memo({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g)
  return (
    <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap break-words">
      {parts.map((p, i) =>
        /^https?:\/\//.test(p)
          ? <a key={i} href={p} target="_blank" rel="noreferrer" className="text-accent-blue underline break-all">{p}</a>
          : p,
      )}
    </p>
  )
}

const field = 'w-full rounded-xl bg-ink-card border border-ink-line px-3 py-2 text-base outline-none'

function Editor({ spot, onDone }: { spot: Spot; onDone: () => void }) {
  const [name, setName] = useState(spot.name)
  const [memo, setMemo] = useState(spot.memo)
  const [genre, setGenre] = useState(spot.genre ?? '')
  const [region, setRegion] = useState(spot.region)
  // 都道府県はアプリの中だけの情報。マイマップ用のKMLには出さない（レイヤは「地方」のまま）
  const [pref, setPref] = useState(spot.pref && spot.pref !== '00' ? spot.pref : '')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const save = async () => {
    if (!name.trim()) { showToast('名前を入れてください', 'error'); return }
    await patchSpot(spot.id, {
      name: name.trim(), memo: memo.trim(), genre: genre || undefined, ...regionPatch(spot, region),
      // 変えたときだけ書く。空にしたときは '00'（不明）にして、自動の調べ直しで勝手に戻らないようにする
      ...(pref !== (spot.pref && spot.pref !== '00' ? spot.pref : '') ? { pref: pref || '00' } : {}),
    })
    showToast('保存しました', 'success')
    onDone()
  }

  return (
    <div className="space-y-3" data-working>
      <label className="block text-sm text-ink-muted">名前
        <input value={name} onChange={(e) => setName(e.target.value)} className={`${field} mt-1 text-ink-text`} />
      </label>
      <label className="block text-sm text-ink-muted">メモ
        <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={7} className={`${field} mt-1 text-ink-text leading-relaxed`} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm text-ink-muted">地方（レイヤ）
          <select value={region} onChange={(e) => setRegion(e.target.value)} className={`${field} mt-1 text-ink-text`}>
            {[...new Set([...REGIONS, spot.region])].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="block text-sm text-ink-muted">都道府県
          <select value={pref} onChange={(e) => setPref(e.target.value)} className={`${field} mt-1 text-ink-text`}>
            <option value="">不明</option>
            {Object.keys(PREF_NAMES).sort().map((p) => <option key={p} value={p}>{PREF_NAMES[p]}</option>)}
          </select>
        </label>
        <label className="block text-sm text-ink-muted">ジャンル
          <select value={genre} onChange={(e) => setGenre(e.target.value)} className={`${field} mt-1 text-ink-text`}>
            <option value="">未分類</option>
            {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-ink-muted leading-relaxed">都道府県は、このアプリの中だけで使います。マイマップ用のKMLには出ず、レイヤは「地方」のままです。</p>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button onClick={onDone} className="rounded-xl py-3 font-medium text-ink-muted border border-ink-line">やめる</button>
        <button onClick={() => void save()} className="rounded-xl py-3 font-medium text-white bg-accent-blue">保存</button>
      </div>
      <button onClick={() => setConfirmDelete(true)} className="w-full py-2 text-sm text-accent-red">このスポットを消す</button>
      {confirmDelete && (
        <ConfirmSheet
          title="このスポットを消しますか？"
          message={`「${spot.name}」とそのメモを、この端末から消します。元に戻せません。`}
          confirmLabel="消す"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => { setConfirmDelete(false); void removeSpots([spot.id]).then(() => showToast('消しました')) }}
        />
      )}
    </div>
  )
}

function Body({ spot, onMap, onClose }: { spot: Spot; onMap: boolean; onClose: () => void }) {
  const me = useMe()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  // 例「福岡県（九州・沖縄）」。かっこの中はマイマップのレイヤ（地方）
  const place = spot.pref && spot.pref !== '00' && PREF_NAMES[spot.pref] !== spot.region ? `${PREF_NAMES[spot.pref]}（${spot.region}）` : spot.region
  const btn = 'h-11 rounded-xl border border-ink-line text-sm font-medium flex items-center justify-center gap-1.5'

  return (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold leading-snug break-words">{spot.name}</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            {place}{me && <> ・ ここから {fmtDist(distSq(me, spot))}</>}
          </p>
        </div>
        <button onClick={onClose} aria-label="閉じる" className="shrink-0 w-9 h-9 -mr-1 -mt-1 grid place-items-center rounded-full bg-ink-card text-ink-muted">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      {editing ? (
        <div className="mt-3"><Editor spot={spot} onDone={() => setEditing(false)} /></div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 mt-2 text-xs">
            <span className="rounded-full px-2.5 py-1 bg-ink-card text-ink-muted">{spot.genre ?? '未分類'}</span>
            {spot.addedAt && <span className="rounded-full px-2.5 py-1 bg-ink-card text-ink-muted">{fmtDate(spot.addedAt)} 登録</span>}
          </div>
          <div className="mt-3 border-t border-ink-line pt-3">
            {spot.memo ? <Memo text={spot.memo} /> : <p className="text-sm text-ink-muted">メモはありません</p>}
          </div>
          <div className="grid grid-cols-3 gap-2 mt-4">
            <a href={directionsUrl(spot.lat, spot.lng)} target="_blank" rel="noreferrer" className="h-11 rounded-xl bg-accent-blue text-white text-sm font-semibold flex items-center justify-center">ナビ</a>
            {onMap
              ? <a href={placeUrl(spot.lat, spot.lng, spot.name)} target="_blank" rel="noreferrer" className={btn}>{hasMouse ? 'Googleマップ' : '地図アプリ'}</a>
              : <button onClick={() => { showOnMap(spot.id); navigate('/map') }} className={btn}>地図で見る</button>}
            <button onClick={() => setEditing(true)} className={btn}>編集</button>
          </div>
        </>
      )}
    </>
  )
}

function Handle({ drag }: { drag: ReturnType<typeof useBottomSheetDrag> }): ReactNode {
  return (
    <div className="pt-3 pb-2 touch-none cursor-grab active:cursor-grabbing shrink-0" {...drag.handleProps}>
      <div className="w-10 h-1 bg-ink-line rounded-full mx-auto" />
    </div>
  )
}

/** リストなどから開く、画面に重ねる詳細 */
export function SpotModal({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const drag = useBottomSheetDrag(onClose)
  useBackClose(onClose)
  const box = useDialogFocus()
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end lg:items-center" onClick={onClose} role="dialog" aria-modal="true" aria-label={spot.name} ref={box} tabIndex={-1}>
      <div
        className="w-full max-h-[88%] flex flex-col bg-ink-soft rounded-t-3xl lg:rounded-3xl mx-auto max-w-lg"
        style={{ transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <Handle drag={drag} />
        <div className="overflow-y-auto px-5 pb-6 safe-b"><Body spot={spot} onMap={false} onClose={onClose} /></div>
      </div>
    </div>
  )
}

/** パソコン用: 地図の横の一覧に重ねて出す詳細。一覧は下に残しておき、閉じると元の位置へ戻る */
export function SpotPanel({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  useBackClose(onClose)
  return (
    <div data-sheet className="absolute inset-0 z-20 flex flex-col bg-ink-soft">
      <div className="shrink-0 px-2 py-2 border-b border-ink-line">
        <button onClick={onClose} className="h-9 px-3 rounded-full text-sm font-medium text-accent-blue hover:bg-ink-card flex items-center gap-1.5">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          一覧へ戻る
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4"><Body key={spot.id} spot={spot} onMap onClose={onClose} /></div>
    </div>
  )
}

/** 地図の下に出す詳細。地図は見えたままで、動かせる */
export function SpotDock({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const drag = useBottomSheetDrag(onClose)
  useBackClose(onClose)
  return (
    <div
      data-sheet
      className="absolute left-0 right-0 bottom-0 z-20 max-h-[62%] flex flex-col bg-ink-soft rounded-t-3xl shadow-[0_-4px_20px_rgba(0,0,0,0.15)] mx-auto max-w-lg"
      style={{ transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out' }}
    >
      <Handle drag={drag} />
      <div className="overflow-y-auto px-5 pb-4"><Body key={spot.id} spot={spot} onMap onClose={onClose} /></div>
    </div>
  )
}
