import { applyUpdate, useUpdateReady } from '../lib/appUpdate'

/** 新しい版の準備ができたことを知らせる帯。作業中の内容を消さないよう、切り替えは押したときだけ */
export default function UpdateBanner() {
  if (!useUpdateReady()) return null
  return (
    <div role="status" className="shrink-0 mx-3 mb-1 rounded-2xl bg-ink-text text-ink px-4 py-2 flex items-center gap-3">
      <span className="text-sm min-w-0 flex-1">新しい版があります</span>
      <button onClick={applyUpdate} className="shrink-0 h-9 px-4 rounded-full bg-ink text-ink-text text-sm font-semibold active:opacity-80">更新する</button>
    </div>
  )
}
