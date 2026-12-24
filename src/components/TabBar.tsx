import { NavLink, useNavigate } from 'react-router-dom'
import type { MouseEvent, ReactNode } from 'react'
import { hasUnsaved, leave } from '../lib/discard'

const tabs: { to: string; label: string; icon: ReactNode }[] = [
  { to: '/map', label: '地図', icon: <Pin /> },
  { to: '/list', label: 'リスト', icon: <List /> },
  { to: '/settings', label: '設定', icon: <Gear /> },
]

/** 書きかけがあるときは、移る前にたずねる */
function useGuardedNav() {
  const navigate = useNavigate()
  return (to: string) => (e: MouseEvent) => { if (hasUnsaved()) { e.preventDefault(); leave(() => navigate(to)) } }
}

export default function TabBar() {
  const guard = useGuardedNav()
  return (
    <nav
      aria-label="メインメニュー"
      className="shrink-0 px-[10px] pt-2 mx-auto w-full max-w-xl"
      style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
    >
      <div className="tabbar-h h-[60px] bg-ink-soft/95 backdrop-blur rounded-[1.75rem] border border-ink-line grid grid-cols-3 shadow-[0_4px_20px_rgba(0,0,0,0.12)]">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            onClick={guard(t.to)}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 whitespace-nowrap text-[0.6875rem] ${isActive ? 'text-accent-blue' : 'text-ink-muted'}`
            }
          >
            {t.icon}
            <span>{t.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

/** パソコン用の、左端の縦のメニュー。一覧は地図の横にいつも出ているので、「リスト」は置かない */
export function SideRail() {
  const guard = useGuardedNav()
  const item = ({ isActive }: { isActive: boolean }) =>
    `w-14 py-2 rounded-2xl flex flex-col items-center gap-1 text-[0.6875rem] hover:bg-ink-card ${isActive ? 'text-accent-blue bg-ink-card font-medium' : 'text-ink-muted'}`
  return (
    <nav aria-label="メインメニュー" className="shrink-0 w-[72px] h-full bg-ink-soft border-r border-ink-line flex flex-col items-center py-3 gap-1">
      <NavLink to="/map" onClick={guard('/map')} className={item}><Pin /><span>地図</span></NavLink>
      <NavLink to="/settings" onClick={guard('/settings')} className={(a) => `${item(a)} mt-auto`}><Gear /><span>設定</span></NavLink>
    </nav>
  )
}

const svg = { width: 21, height: 21, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

function Pin() {
  return <svg {...svg}><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /></svg>
}
function List() {
  return <svg {...svg}><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>
}
function Gear() {
  return <svg {...svg}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>
}
