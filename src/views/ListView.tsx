import FilterBar from '../components/FilterBar'
import Screen from '../components/Screen'
import SpotList from '../components/SpotList'
import { useFiltered, useFilters } from '../lib/filters'
import { select } from '../lib/ui'

/** リスト（スマホ用。パソコンでは、地図の横に同じ一覧が出る） */
export default function ListView() {
  const list = useFiltered()
  const f = useFilters()
  return (
    <Screen>
      <div className="h-full flex flex-col">
        <div className="shrink-0 px-3 pt-2 pb-2" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
          <FilterBar showSort />
          <p className="text-xs text-ink-muted mt-2 px-1" aria-live="polite">{list.length.toLocaleString()}件</p>
        </div>
        <SpotList list={list} onPick={select} resetKey={f} />
      </div>
    </Screen>
  )
}
