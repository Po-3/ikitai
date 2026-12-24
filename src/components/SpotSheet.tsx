import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Spot } from '../types'
import { GENRES, REGIONS } from '../types'
import { distSq, fmtDist } from '../lib/geo'
import { leave, useDirty } from '../lib/discard'
import { genreOf, isGuessedGenre } from '../lib/genre'
import { directionsUrl, googleSearchUrl } from '../lib/mapLink'
import { findDates, fmtDate } from '../lib/memoParse'
import { regionPatch } from '../lib/layerCheck'
import { PREF_NAMES } from '../lib/prefNames'
import { getSpots, patchSpot, removeSpots, saveSpot, useMe } from '../lib/store'
import { showToast } from '../lib/toast'
import { showOnMap } from '../lib/ui'
import { useBackClose } from '../lib/useBackClose'
import { useBottomSheetDrag } from '../lib/useBottomSheetDrag'
import { useDialogFocus } from '../lib/useDialogFocus'
import ConfirmSheet from './ConfirmSheet'
import GenreIcon from './GenreIcon'

/** 文をURLとそれ以外に分ける（奇数番目がURL）。URLのすぐ後ろに続く日本語・句読点・閉じかっこは含めない */
function splitUrls(text: string): string[] {
  const out: string[] = []
  let at = 0
  for (const m of text.matchAll(/https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/g)) {
    let url = m[0].replace(/[.,;:!?'\]]+$/, '')
    // 「…/Foo_(bar)」のように、URLの中で開いたかっこは残す
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1).replace(/[.,;:!?'\]]+$/, '')
    out.push(text.slice(at, m.index), url)
    at = m.index + url.length
  }
  out.push(text.slice(at))
  return out
}

/** メモの中のURLを、押せるリンクにする */
function Memo({ text }: { text: string }) {
  return (
    <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap break-words">
      {splitUrls(text).map((p, i) =>
        i % 2
          ? <a key={i} href={p} target="_blank" rel="noreferrer" className="text-accent-blue underline break-all">{p}</a>
          : p,
      )}
    </p>
  )
}

const field = 'w-full rounded-xl bg-ink-card border border-ink-line px-3 py-2 text-base outline-none'

function Editor({ spot, onDone }: { spot: Spot; onDone: () => void }) {
  // 開いたときの内容。書いている間に別の端末の変更が届いても、ここで変えなかった項目は上書きしない
  const [was] = useState(spot)
  const [name, setName] = useState(spot.name)
  const [memo, setMemo] = useState(spot.memo)
  const [genreWas] = useState(() => genreOf(spot) ?? '')
  const [genre, setGenre] = useState(genreWas)
  const [region, setRegion] = useState(spot.region)
  // 都道府県はアプリの中だけの情報。マイマップ用のKMLには出さない（レイヤは「地方」のまま）
  const prefWas = was.pref && was.pref !== '00' ? was.pref : ''
  const [pref, setPref] = useState(prefWas)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useDirty(name !== was.name || memo !== was.memo || genre !== genreWas || region !== was.region || pref !== prefWas)

  const save = async () => {
    if (!name.trim()) { showToast('名前を入れてください', 'error'); return }
    const patch: Partial<Spot> = {
      ...(name !== was.name ? { name: name.trim() } : {}),
      ...(memo !== was.memo ? { memo: memo.trim() } : {}),
      ...(region !== was.region ? regionPatch(spot, region) : {}),
      // 変えたときだけ書く（推定で出しているだけのジャンルを、手で選んだものとして保存しない）。空の文字は「未分類」を選んだ印
      ...(genre !== genreWas ? { genre } : {}),
      // 変えたときだけ書く。空にしたときは '00'（不明）にして、自動の調べ直しで勝手に戻らないようにする
      ...(pref !== prefWas ? { pref: pref || '00' } : {}),
    }
    // 何も変えていなければ、書き込みも同期もしない
    if (!Object.keys(patch).length) { onDone(); return }
    try {
      if (!(await patchSpot(spot.id, patch))) { showToast('このスポットは、ほかの端末で消されています', 'error'); return }
    } catch { showToast('保存できませんでした。もう一度お試しください', 'error'); return }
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
            {[...new Set([...REGIONS, ...getSpots().map((s) => s.region)])].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="block text-sm text-ink-muted">都道府県
          <select value={pref} onChange={(e) => setPref(e.target.value)} className={`${field} mt-1 text-ink-text`}>
            <option value="">不明</option>
            {Object.keys(PREF_NAMES).sort().map((p) => <option key={p} value={p}>{PREF_NAMES[p]}</option>)}
          </select>
        </label>
        <label className="block text-sm text-ink-muted">ジャンル{isGuessedGenre(spot) && genre === genreWas && '（自動）'}
          <select value={genre} onChange={(e) => setGenre(e.target.value)} className={`${field} mt-1 text-ink-text`}>
            <option value="">未分類</option>
            {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-ink-muted leading-relaxed">都道府県は、このアプリの中だけで使います。マイマップ用のKMLには出ず、レイヤは「地方」のままです。</p>
      <div className="sticky z-10 -bottom-4 -mx-5 px-5 pt-2 pb-4 bg-ink-soft grid grid-cols-2 gap-2">
        <button onClick={() => leave(onDone)} className="rounded-xl py-3 font-medium text-ink-muted border border-ink-line">やめる</button>
        <button onClick={() => void save()} className="rounded-xl py-3 font-medium text-white bg-accent-blue">保存</button>
      </div>
      <button onClick={() => setConfirmDelete(true)} className="w-full min-h-11 text-sm text-accent-red">このスポットを消す</button>
      {confirmDelete && (
        <ConfirmSheet
          title="このスポットを消しますか？"
          message={`「${spot.name}」とそのメモを消します。消した直後なら、画面の下の「元に戻す」で戻せます。`}
          confirmLabel="消す"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => { setConfirmDelete(false); void removeSpots([spot.id]).then(() => showToast(`「${spot.name}」を消しました`, 'info', { label: '元に戻す', run: () => void saveSpot(spot).then(() => showToast('元に戻しました', 'success')) })) }}
        />
      )}
    </div>
  )
}

const icon = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
const action = 'min-w-0 h-14 rounded-2xl text-xs font-medium flex flex-col items-center justify-center gap-0.5 active:opacity-70'
const plain = `${action} bg-ink-card text-ink-text hover:bg-ink-line`

function Body({ spot, onMap, onClose, onEdit, panel }: {
  spot: Spot; onMap: boolean; onClose: () => void
  /** 編集を始めた（狭いシートを広げる） */
  onEdit?: () => void
  /** パソコンの横の画面。「一覧へ戻る」があるので、×は出さない */
  panel?: boolean
}) {
  const me = useMe()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const genre = genreOf(spot)
  // 例「福岡県（九州・沖縄）」。かっこの中はマイマップのレイヤ（地方）
  const place = spot.pref && spot.pref !== '00' && PREF_NAMES[spot.pref] !== spot.region ? `${PREF_NAMES[spot.pref]}（${spot.region}）` : spot.region
  // 登録日は、メモの先頭に同じ日付が書いてあれば出さない（同じ日付が2つ並ばないように）
  const dated = !!spot.addedAt && findDates(spot.memo).some((d) => d.date === spot.addedAt)

  return (
    <>
      <div className="flex items-start gap-3">
        <GenreIcon genre={genre} className="w-11 h-11" />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold leading-snug break-words">{spot.name}</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            {[genre ?? '未分類', place, me && `ここから ${fmtDist(distSq(me, spot))}`].filter(Boolean).join(' ・ ')}
          </p>
        </div>
        {!panel && <button onClick={onClose} aria-label="閉じる" className="shrink-0 hit w-9 h-9 -mr-1 grid place-items-center rounded-full bg-ink-card text-ink-muted">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>}
      </div>
      {editing ? (
        <div className="mt-3"><Editor spot={spot} onDone={() => setEditing(false)} /></div>
      ) : (
        <>
          {/* 操作はメモより上に置く。メモが長くても、送らずに押せるように */}
          <div className={`grid gap-2 mt-3 ${onMap ? 'grid-cols-3' : 'grid-cols-4'}`}>
            <a href={directionsUrl(spot.lat, spot.lng)} target="_blank" rel="noreferrer" className={`${action} bg-accent-blue text-white`}>
              <svg {...icon}><path d="M3 11 21 3l-8 18-2.5-7.5L3 11Z" /></svg>ナビ
            </a>
            {!onMap && (
              <button onClick={() => { showOnMap(spot.id); navigate('/map') }} aria-label="地図で見る" className={plain}>
                <svg {...icon}><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /></svg>地図
              </button>
            )}
            <a href={googleSearchUrl(spot.lat, spot.lng, spot.name)} target="_blank" rel="noreferrer" className={plain} aria-label="調べる（営業時間や写真をGoogleマップで見る）" title="営業時間や写真をGoogleマップで見る">
              <svg {...icon}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3M11 8v6M8 11h6" /></svg>調べる
            </a>
            <button onClick={() => { setEditing(true); onEdit?.() }} className={plain}>
              <svg {...icon}><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" /></svg>編集
            </button>
          </div>
          <div className="mt-3 border-t border-ink-line pt-3">
            {spot.memo ? <Memo text={spot.memo} /> : <p className="text-sm text-ink-muted">メモはありません</p>}
            {spot.addedAt && !dated && <p className="mt-2 text-xs text-ink-muted">{fmtDate(spot.addedAt)} 登録</p>}
          </div>
        </>
      )}
    </>
  )
}

function Handle({ drag, tall }: { drag: ReturnType<typeof useBottomSheetDrag>; tall?: boolean }): ReactNode {
  return (
    <div className="pt-3 pb-2 touch-none cursor-grab active:cursor-grabbing shrink-0" title={tall == null ? undefined : tall ? '下へ引くと縮みます' : '上へ引くと広がります'} {...drag.handleProps}>
      <div className="w-10 h-1 bg-ink-line rounded-full mx-auto" />
    </div>
  )
}

/** リストなどから開く、画面に重ねる詳細 */
export function SpotModal({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const close = () => leave(onClose)
  const drag = useBottomSheetDrag(close)
  useBackClose(close)
  const box = useDialogFocus()
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end lg:items-center" onClick={close} role="dialog" aria-modal="true" aria-label={spot.name} ref={box} tabIndex={-1}>
      <div
        ref={drag.sheetRef}
        className="w-full max-h-[88%] flex flex-col bg-ink-soft rounded-t-3xl lg:rounded-3xl mx-auto max-w-lg"
        style={{ transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out' }}
        onClick={(e) => e.stopPropagation()}
      >
        <Handle drag={drag} />
        <div className="overflow-y-auto overscroll-contain px-5 pb-4"><Body spot={spot} onMap={false} onClose={close} /></div>
        <div className="shrink-0 safe-b" />
      </div>
    </div>
  )
}

/** パソコン用: 地図の横の一覧に重ねて出す詳細。一覧は下に残しておき、閉じると元の位置へ戻る */
export function SpotPanel({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const close = () => leave(onClose)
  useBackClose(close)
  return (
    <div data-sheet className="absolute inset-0 z-20 flex flex-col bg-ink-soft">
      <div className="shrink-0 px-2 py-2 border-b border-ink-line">
        <button onClick={close} className="h-10 px-3 rounded-full text-sm font-medium text-accent-blue hover:bg-ink-card flex items-center gap-1.5">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          一覧へ戻る
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4"><Body key={spot.id} spot={spot} onMap panel onClose={close} /></div>
    </div>
  )
}

/** 地図の下に出す詳細。地図は見えたままで、動かせる。ハンドルを上へ引くと広がり、下へスライドすると閉じる（広げてあるときは縮み、長く引くと閉じる） */
export function SpotDock({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const [tall, setTall] = useState(false)
  const close = () => leave(onClose)
  const drag = useBottomSheetDrag((far) => { if (tall && !far) setTall(false); else close() }, () => setTall((v) => !v))
  useBackClose(close)
  return (
    <div
      data-sheet
      ref={drag.sheetRef}
      className={`absolute left-0 right-0 bottom-0 z-20 ${tall ? 'max-h-[92%]' : 'max-h-[56%]'} flex flex-col bg-ink-soft rounded-t-3xl shadow-[0_-4px_20px_rgba(0,0,0,0.15)] mx-auto max-w-lg short:max-h-[92%] short:mx-0 short:left-3 short:right-auto short:w-[20rem]`}
      style={{ transform: `translateY(${drag.offset}px)`, transition: drag.offset ? 'none' : 'transform 160ms ease-out, max-height 200ms ease-out' }}
    >
      <Handle drag={drag} tall={tall} />
      <div className="overflow-y-auto overscroll-contain px-5 pb-4"><Body key={spot.id} spot={spot} onMap onEdit={() => setTall(true)} onClose={close} /></div>
    </div>
  )
}
