import { useBackClose } from '../lib/useBackClose'

/** ＋ボタンで登録するとき: 画面の中央にピンを固定し、地図のほうを動かして場所を合わせる */
export default function PlacingBar({ onCancel, onPlace }: { onCancel: () => void; onPlace: () => void }) {
  useBackClose(onCancel)
  return (
    <>
      <svg className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-full pointer-events-none text-[#5b6068] drop-shadow-lg" width="44" height="54" viewBox="0 0 40 49" aria-hidden="true">
        <path d="M20 48C17 40 3 27 3 14.5A9.6 9.6 0 0 1 20 8.4A9.6 9.6 0 0 1 37 14.5C37 27 23 40 20 48Z" fill="currentColor" stroke="#fff" strokeWidth="2.5" />
        <circle cx="20" cy="18" r="5.5" fill="#fff" />
      </svg>
      <div data-sheet className="absolute left-3 right-3 bottom-4 z-20 mx-auto max-w-md short:mx-0 short:right-auto short:w-[20rem] short:bottom-2 rounded-3xl bg-ink-soft border border-ink-line shadow-xl p-4">
        <p className="text-sm font-medium text-center text-balance">地図を動かして、ピンの先を合わせてください</p>
        <p className="short:hidden mt-1 text-xs text-ink-muted text-center text-balance">店名が分かるときは、上の検索からも登録できます</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button onClick={onCancel} className="h-12 rounded-xl font-medium text-ink-muted border border-ink-line">やめる</button>
          <button onClick={onPlace} className="h-12 rounded-xl font-medium text-white bg-accent-blue">ここに登録</button>
        </div>
      </div>
    </>
  )
}
