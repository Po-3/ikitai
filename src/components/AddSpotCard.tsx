import { useMemo } from 'react'
import { replaceDraft } from '../lib/discard'
import { googleSearchUrl } from '../lib/mapLink'
import { findDuplicate, findRegistered } from '../lib/placeSearch'
import { useSpots } from '../lib/store'
import { useBackClose } from '../lib/useBackClose'
import type { AddDraft, AddTarget } from './AddSpotSheet'

/**
 * 登録する前に、周辺の地図を確かめるための小さいカード。
 * 出ているあいだも地図は自由に動かせる。地図に触れても消えず、「×」（か端末の「戻る」）でだけ、登録をやめる。
 */
export default function AddSpotCard({ at, draft, written, away, onBack, onOpen, onOpenSpot, onClose, panel }: {
  at: AddTarget
  draft: AddDraft
  /** 登録画面に、もう何か書いてあるか */
  written: boolean
  /** 地図を動かして、ピンが見えなくなっているか */
  away: boolean
  /** 地図を、ピンの場所へ戻す */
  onBack: () => void
  onOpen: () => void
  /** 登録済みのスポットを見に行く（閉じると、このカードに戻る） */
  onOpenSpot: (id: string) => void
  onClose: () => void
  /** パソコン用: 地図に重ねず、横の一覧の下に出す */
  panel?: boolean
}) {
  const close = () => replaceDraft(onClose)
  useBackClose(close)
  const spots = useSpots()
  const name = draft.name.trim()
  // もう登録してあるかもしれないことは、登録画面を開く前に分かるようにする
  const near = useMemo(() => {
    const here = { name, lat: at.lat, lng: at.lng }
    return findDuplicate(here, spots) ?? findRegistered(here, spots)
  }, [name, at.lat, at.lng, spots])
  return (
    <section
      data-sheet
      aria-label="登録する場所"
      className={panel
        ? 'relative z-10 shrink-0 bg-ink-soft border-t border-ink-line shadow-[0_-4px_20px_rgba(0,0,0,0.12)] p-4'
        : 'absolute left-3 right-3 bottom-4 z-20 mx-auto max-w-md short:mx-0 short:right-auto short:w-[20rem] short:bottom-2 short:max-h-[92%] max-h-[70%] overflow-y-auto rounded-3xl bg-ink-soft border border-ink-line shadow-xl p-4'}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-ink-muted flex items-center gap-1.5"><span className="shrink-0 w-2.5 h-2.5 rounded-full bg-[#5b6068] ring-1 ring-white/60" aria-hidden="true" />{written ? '未登録 ・ 書きかけあり' : '未登録'}</p>
          <h2 className="mt-0.5 font-semibold leading-snug line-clamp-2 break-words">{name || '名前はまだありません'}</h2>
          <p className="mt-0.5 text-sm text-ink-muted leading-snug line-clamp-2 break-words">{at.address || '地図で選んだ場所'}</p>
        </div>
        <button onClick={close} aria-label="登録をやめる" title="登録をやめる" className="shrink-0 w-11 h-11 -mt-1.5 -mr-1.5 grid place-items-center text-ink-muted">
          <span className="w-9 h-9 grid place-items-center rounded-full bg-ink-card">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </span>
        </button>
      </div>
      {near && (
        <button onClick={() => onOpenSpot(near.id)} className="mt-2 w-full rounded-xl border border-warn-line bg-warn-bg text-warn-text min-h-11 px-3 py-2 text-left text-sm leading-snug break-words">近くに「{near.name}」が登録済みです ›</button>
      )}
      {away && <button onClick={onBack} className="mt-1 h-11 -ml-2 px-2 text-sm font-medium text-accent-blue">ピンの場所へ戻る</button>}
      <div className={`mt-3 grid gap-2 ${name ? 'grid-cols-[2fr_3fr]' : ''}`}>
        {name && (
          <a href={googleSearchUrl(at.lat, at.lng, name)} target="_blank" rel="noreferrer" aria-label="調べる（営業時間や写真をGoogleマップで見る）" title="営業時間や写真をGoogleマップで見る" className="h-12 rounded-xl font-medium border border-ink-line grid place-items-center hover:bg-ink-card">調べる</a>
        )}
        <button onClick={onOpen} className="h-12 rounded-xl font-medium text-white bg-accent-blue">{written ? '登録の続き' : '登録'}</button>
      </div>
    </section>
  )
}
