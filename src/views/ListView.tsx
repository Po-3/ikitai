import { useNavigate } from 'react-router-dom'
import FilterBar, { SortChip } from '../components/FilterBar'
import Screen from '../components/Screen'
import SpotList from '../components/SpotList'
import { useFiltered, useFilters } from '../lib/filters'
import { askSearchOnMap, select } from '../lib/ui'

/** リスト（スマホ用。パソコンでは、地図の横に同じ一覧が出る） */
export default function ListView() {
  const list = useFiltered()
  const f = useFilters()
  const navigate = useNavigate()
  return (
    <Screen>
      <div className="h-full flex flex-col">
        <div className="shrink-0 px-3 pb-1" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
          <FilterBar />
          <div className="mt-1 pl-1 flex items-center justify-between gap-3">
            <p className="text-sm text-ink-muted" aria-live="polite"><b className="text-ink-text font-semibold">{list.length.toLocaleString()}</b>件</p>
            <SortChip />
          </div>
        </div>
        <SpotList list={list} onPick={select} resetKey={f} remember="list" onSearchMap={() => { askSearchOnMap(); navigate('/map') }} />
      </div>
    </Screen>
  )
}
