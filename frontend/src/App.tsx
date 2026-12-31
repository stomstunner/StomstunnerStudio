import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'

import { ActiveJobPill } from './components/ActiveJobPill'
import { api, type SystemStatus } from './api'
import { ReviewHeaderContext, type ReviewHeaderState } from './components/ReviewHeaderContext'

const navGroups = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Home', icon: 'spark', end: true },
      { to: '/create', label: 'Create', icon: 'plus' },
      { to: '/history', label: 'History', icon: 'layers' },
    ],
  },
  {
    label: 'Distribution',
    items: [
      { to: '/social', label: 'Social studio', icon: 'send' },
      { to: '/publishing', label: 'Publishing setup', icon: 'settings' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { to: '/assistant', label: 'App assistant', icon: 'chat' },
      { to: '/settings', label: 'Settings', icon: 'settings' },
    ],
  },
]

const routeTitles: [RegExp, string][] = [
  [/^\/$/, 'Studio overview'],
  [/^\/create\/?$/, 'Create a video'],
  [/^\/history\/?$/, 'Your library'],
  [/^\/publishing\/?$/, 'Accounts & publishing'],
  [/^\/social\/?$/, 'Social channels'],
  [/^\/assistant\/?$/, 'App assistant'],
  [/^\/settings\/?$/, 'Workspace settings'],
  [/^\/jobs\/[^/]+\/clips/, 'Review your clips'],
  [/^\/jobs\/[^/]+/, 'Job progress'],
]

export function App() {
  const [system, setSystem] = useState<SystemStatus | null>(null)
  const [reviewHeader, setReviewHeader] = useState<ReviewHeaderState | null>(null)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('stomstunner-sidebar-collapsed') === 'true' } catch { return false }
  })
  const location = useLocation()
  const pageTitle = routeTitles.find(([pattern]) => pattern.test(location.pathname))?.[1] ?? 'Page not found'
  const isAssistant = location.pathname === '/assistant'
  const isClipReview = /^\/jobs\/[^/]+\/clips/.test(location.pathname)

  useEffect(() => {
    api.system().then(setSystem).catch(() => setSystem(null))
  }, [])

  useEffect(() => {
    setMobileNavOpen(false)
  }, [location.pathname])

  useEffect(() => {
    document.title = `${pageTitle} · StomstunnerStudio`
  }, [pageTitle])

  useEffect(() => {
    try { localStorage.setItem('stomstunner-sidebar-collapsed', String(sidebarCollapsed)) } catch { /* storage is optional */ }
  }, [sidebarCollapsed])

  return (
    <ReviewHeaderContext.Provider value={setReviewHeader}>
    <div className={`app-frame ${isClipReview ? 'h-dvh overflow-hidden' : 'min-h-screen'} text-white`}>
      {mobileNavOpen && <button aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden" />}

      <aside className={`app-sidebar fixed inset-y-0 left-0 z-50 flex w-[268px] flex-col border-r border-white/[0.07] bg-[#0b0d14]/95 px-4 pb-4 pt-5 backdrop-blur-2xl transition-all duration-300 lg:translate-x-0 ${sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-[268px]'} ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <Link to="/" className="group flex items-center gap-3 rounded-xl px-2 py-2.5" aria-label="StomstunnerStudio home">
          <span className="brand-mark grid size-10 shrink-0 place-items-center rounded-xl text-xs font-black tracking-tight">SS</span>
          <span className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}><span className="block text-sm font-bold tracking-tight">StomstunnerStudio</span><span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-[0.19em] text-zinc-600">AI video studio</span></span>
          <span className={`ml-auto hidden text-zinc-700 transition group-hover:text-violet-300 lg:block ${sidebarCollapsed ? 'lg:hidden' : ''}`}>↗</span>
        </Link>

        <Link to="/create" title="New video project" className={`sidebar-create mt-7 flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold text-white transition hover:-translate-y-0.5 ${sidebarCollapsed ? 'lg:px-0' : ''}`}>
          <Icon name="plus" />{!sidebarCollapsed && <span>New video project</span>}
        </Link>

        <nav aria-label="Main navigation" className="mt-8 flex-1 space-y-7 overflow-y-auto">
          {navGroups.map((group) => <div key={group.label}>
            <p className={`mb-2 px-3 text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-600 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{group.label}</p>
            <div className="space-y-1">
              {group.items.map((item) => <NavItem key={item.to} to={item.to} label={item.label} icon={item.icon} end={item.end} collapsed={sidebarCollapsed} />)}
            </div>
          </div>)}
          <div className={`rounded-xl border border-white/[0.06] bg-white/[0.025] p-3.5 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <p className="text-[10px] font-semibold text-zinc-400">Your workflow</p>
            <p className="mt-1.5 text-[10px] leading-4 text-zinc-600">Create clips, review exports, then publish to the channels you choose.</p>
            <Link to="/assistant" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-violet-300 hover:text-violet-200">Need help? <span aria-hidden="true">→</span></Link>
          </div>
        </nav>

        <Link to="/settings" title="Rendering and AI status" className={`mt-4 flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 transition hover:border-white/[0.13] ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}>
          <span className={`size-2 rounded-full ${system?.ready ? 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,.75)]' : 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,.55)]'}`} />
          <span className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}><span className="block text-[10px] font-semibold text-zinc-300">{system?.ready ? `${system.accel.toUpperCase()} · Ready` : 'Check system setup'}</span><span className="mt-0.5 block text-[9px] text-zinc-600">Rendering & AI status</span></span>
          {!sidebarCollapsed && <Icon name="chevron" />}
        </Link>
        {!sidebarCollapsed && <p className="px-3 pt-4 text-[9px] text-zinc-700">STOMSTUNNERSTUDIO · LOCAL WORKSPACE</p>}
      </aside>

      <div className={`${isClipReview ? 'h-dvh overflow-hidden' : 'min-h-screen'} transition-[padding] duration-300 ${sidebarCollapsed ? 'lg:pl-[76px]' : 'lg:pl-[268px]'}`}>
        <header className="app-topbar sticky top-0 z-30 flex h-[68px] shrink-0 items-center gap-3 border-b border-white/[0.06] px-4 backdrop-blur-xl sm:px-6 lg:px-9">
          <button onClick={() => setMobileNavOpen(true)} aria-label="Open navigation" className="grid size-9 place-items-center rounded-lg border border-white/[0.08] text-zinc-300 hover:bg-white/[0.06] lg:hidden"><Icon name="menu" /></button>
          <button onClick={() => setSidebarCollapsed((value) => !value)} aria-label={sidebarCollapsed ? 'Expand main sidebar' : 'Collapse main sidebar'} aria-expanded={!sidebarCollapsed} title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'} className="hidden size-9 place-items-center rounded-lg border border-white/[0.08] text-zinc-400 transition hover:border-violet-400/30 hover:text-white lg:grid"><Icon name={sidebarCollapsed ? 'panelRight' : 'panelLeft'} /></button>
          {isClipReview && reviewHeader ? (
            <>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <button onClick={reviewHeader.onBack} className="shrink-0 text-[10px] font-semibold text-zinc-500 transition hover:text-violet-200">← All jobs</button>
                <span className="h-7 w-px shrink-0 bg-white/[0.08]" />
                <p title={reviewHeader.title} className="truncate text-sm font-semibold tracking-tight text-zinc-100">{reviewHeader.title}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                <span className="numeric hidden text-[10px] text-zinc-400 md:inline">{reviewHeader.clipCount} clips · {reviewHeader.keptCount} kept</span>
                <button onClick={reviewHeader.onExportKept} disabled={reviewHeader.exportDisabled} className="btn btn-primary h-8 px-2.5 text-[9px] disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:px-4 sm:text-[11px]">Export kept</button>
              </div>
            </>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="hidden items-center gap-2 text-[9px] font-medium uppercase tracking-[0.17em] text-zinc-600 sm:flex"><span>Workspace</span><span className="text-zinc-800">/</span><span className="text-zinc-400">{pageTitle}</span></div>
              <p className="truncate text-sm font-semibold tracking-tight text-zinc-100 sm:mt-1">{pageTitle}</p>
            </div>
          )}
          <ActiveJobPill />
          <span className="hidden items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-[10px] text-zinc-400 sm:inline-flex"><span className={`size-1.5 rounded-full ${system?.ready ? 'bg-emerald-400' : 'bg-amber-400'}`} />{system?.ready ? 'Studio ready' : 'Setup needed'}</span>
          <Link to="/settings" aria-label="Open settings" title="Workspace settings" className="grid size-9 place-items-center rounded-lg border border-white/[0.08] text-zinc-400 transition hover:border-white/[0.16] hover:text-white"><Icon name="settings" /></Link>
          <span className="grid size-8 place-items-center rounded-full border border-violet-300/20 bg-gradient-to-br from-violet-500/80 to-cyan-500/70 text-[10px] font-bold text-white shadow-[0_0_20px_rgba(139,92,246,.22)]">SS</span>
        </header>

        <main className={`app-content mx-auto w-full max-w-[1700px] px-4 pb-14 pt-7 sm:px-6 lg:px-9 lg:pt-9 ${isAssistant ? 'assistant-app-content' : ''} ${isClipReview ? 'review-app-content' : ''}`}>
          <Outlet />
          {!isAssistant && !isClipReview && <footer className="mx-auto mt-16 flex max-w-[1180px] items-center justify-between border-t border-white/[0.05] pt-4 text-[9px] uppercase tracking-[0.15em] text-zinc-700">
            <span>StomstunnerStudio</span><span>Made for the next frame <span className="text-violet-500">✳</span></span>
          </footer>}
        </main>
      </div>
    </div>
    </ReviewHeaderContext.Provider>
  )
}

function NavItem({ to, label, icon, end, collapsed = false }: { to: string; label: string; icon: string; end?: boolean; collapsed?: boolean }) {
  const location = useLocation()
  const nestedJobRoute = to === '/create' && location.pathname.startsWith('/jobs/')
  return <NavLink to={to} end={end} title={collapsed ? label : undefined} aria-label={label} className={({ isActive }) => { const active = isActive || nestedJobRoute; return `nav-item group relative flex h-10 items-center gap-3 rounded-lg px-3 text-xs font-semibold transition ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${active ? 'nav-item-active text-white' : 'text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200'}` }}>
    {({ isActive }) => { const active = isActive || nestedJobRoute; return <>
      <span className={`${active ? 'text-violet-200' : 'text-zinc-600 group-hover:text-zinc-300'}`}><Icon name={icon} /></span>
      <span className={`flex-1 ${collapsed ? 'lg:hidden' : ''}`}>{label}</span>
      {active && <span className="size-1.5 rounded-full bg-cyan-300 shadow-[0_0_10px_rgba(103,232,249,.8)]" />}
      {label === 'App assistant' && <span className={`rounded bg-violet-400/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-violet-300 ${collapsed ? 'lg:hidden' : ''}`}>AI</span>}
    </> }}
  </NavLink>
}

function Icon({ name }: { name: string }) {
  const common = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const }
  const paths: Record<string, React.ReactNode> = {
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" /></>,
    layers: <><rect x="4" y="4" width="16" height="13" rx="2" /><path d="M8 20h12M2 8v11a2 2 0 0 0 2 2" /></>,
    send: <><path d="m21 3-7.2 18-3.8-7-7-3.8L21 3Z" /><path d="M10 14 21 3" /></>,
    chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8 11h.01M12 11h.01M16 11h.01" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.7 1L15.8 21h-2.7l-.4-1.9a8 8 0 0 1-1.8-.7l-1.6.8-1.8-2.1 1.1-1.5a8 8 0 0 1-.2-1.9l-1.5-1 1-2.6 1.8.1a8 8 0 0 1 1.4-1.2l.1-1.9 2.7-.5.8 1.7a8 8 0 0 1 1.9.4l1.4-1.1 2.2 1.6-.5 1.8a8 8 0 0 1 .7 1.7l1.8.6v2.7l-1.8.5Z" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    panelLeft: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
    panelRight: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  }
  return <svg {...common}>{paths[name] ?? paths.spark}</svg>
}
