import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { api, type PublishingJob, type Settings, type SocialAccount, type SocialPlatform } from '../api'

const PLATFORMS: { id: SocialPlatform; name: string; mark: string }[] = [
  { id: 'youtube', name: 'YouTube', mark: 'YT' },
  { id: 'instagram', name: 'Instagram', mark: 'IG' },
  { id: 'facebook', name: 'Facebook', mark: 'FB' },
  { id: 'x', name: 'X / Twitter', mark: 'X' },
  { id: 'tiktok', name: 'TikTok', mark: 'TT' },
  { id: 'linkedin', name: 'LinkedIn', mark: 'in' },
]
type View = 'accounts' | 'calendar' | 'performance'

export function SocialStudio() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([])
  const [posts, setPosts] = useState<PublishingJob[]>([])
  const [analytics, setAnalytics] = useState<{ totals: Record<string, number>; posts_tracked: number; snapshots: Array<{ platform: string; account_name: string; title: string; views: number | null; likes: number | null; comments: number | null; shares: number | null; fetched_at: string }> } | null>(null)
  const [automation, setAutomation] = useState<Settings['automation']>({ enabled: false, mode: 'review', account_ids: [], routing_mode: 'all_selected', category_routes: {}, rights_confirmed: false })
  const [platform, setPlatform] = useState<SocialPlatform>('youtube')
  const [accountId, setAccountId] = useState('')
  const [view, setView] = useState<View>('accounts')
  const [status, setStatus] = useState('all')
  const [query, setQuery] = useState('')
  const [routeCategory, setRouteCategory] = useState('')
  const [routeAccounts, setRouteAccounts] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [accountRows, postRows, metrics, settings] = await Promise.all([
        api.socialAccounts(), api.publishingJobs(), api.publishingAnalytics(), api.getSettings(),
      ])
      setAccounts(accountRows)
      setPosts(postRows)
      setAnalytics(metrics)
      setAutomation(settings.automation)
      if (accountId && !accountRows.some((item) => item.id === accountId)) setAccountId('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Social workspace could not load.')
    }
  }, [accountId])

  useEffect(() => { void load() }, [load])

  const platformAccounts = useMemo(() => accounts.filter((item) => item.platform === platform), [accounts, platform])
  const selectedAccount = platformAccounts.find((item) => item.id === accountId) ?? null
  const filteredPosts = useMemo(() => posts.filter((post) => {
    if (post.platform !== platform || (accountId && post.account_id !== accountId)) return false
    if (status !== 'all' && post.status !== status) return false
    const needle = query.trim().toLowerCase()
    return !needle || [post.title, post.account_name, post.description, post.error].some((value) => String(value ?? '').toLowerCase().includes(needle))
  }), [accountId, platform, posts, query, status])

  const toggleAutomation = async () => {
    setBusy(true); setError(''); setMessage('')
    try {
      const updated = await api.putSettings({ automation: { ...automation, enabled: !automation.enabled } })
      setAutomation(updated.automation)
      setMessage(updated.automation.enabled ? 'Automation resumed.' : 'Automation paused. New automatic posts will be held.')
    } catch (err) { setError(err instanceof Error ? err.message : 'Automation setting could not be saved.') }
    finally { setBusy(false) }
  }
  const refresh = async () => {
    setBusy(true); setError(''); setMessage('')
    try { await api.refreshPublishing(); await load(); setMessage('Accounts, post statuses and available metrics refreshed.') }
    catch (err) { setError(err instanceof Error ? err.message : 'Refresh failed.') }
    finally { setBusy(false) }
  }
  const retry = async (post: PublishingJob) => {
    setBusy(true); setError(''); setMessage('')
    try { await api.retryPublishing(post.id); await load(); setMessage('Retry submitted for ' + post.account_name + '.') }
    catch (err) { setError(err instanceof Error ? err.message : 'Retry failed.') }
    finally { setBusy(false) }
  }
  const saveRouting = async (next: Settings['automation']): Promise<boolean> => {
    setBusy(true); setError(''); setMessage('')
    try {
      const updated = await api.putSettings({ automation: next })
      setAutomation(updated.automation)
      setMessage('Routing settings saved.')
      return true
    } catch (err) { setError(err instanceof Error ? err.message : 'Routing settings could not be saved.'); return false }
    finally { setBusy(false) }
  }
  const saveCategoryRoute = async () => {
    const key = routeCategory.trim()
    if (!key || !routeAccounts.length) return
    const routes = Object.fromEntries(Object.entries(automation.category_routes).filter(([category]) => category.toLowerCase() !== key.toLowerCase())) as Record<string, string[]>
    routes[key] = routeAccounts
    if (await saveRouting({ ...automation, routing_mode: 'match_category', category_routes: routes })) {
      setRouteCategory('')
      setRouteAccounts([])
    }
  }
  const deleteCategoryRoute = (key: string) => {
    const routes = { ...automation.category_routes }
    delete routes[key]
    void saveRouting({ ...automation, category_routes: routes })
  }

  const platformPosts = posts.filter((post) => post.platform === platform && !post.dry_run)
  const snapshots = analytics?.snapshots.filter((row) => row.platform === platform && (!selectedAccount || row.account_name === selectedAccount.name)) ?? []
  const scheduled = filteredPosts.filter((post) => post.schedule_time)
  const connectedCount = platformAccounts.filter((item) => item.enabled && item.status === 'connected').length

  return <div className="mx-auto max-w-[1360px]">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">Distribution / Social studio</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[40px]">Social channels</h1><p className="mt-2 text-sm text-zinc-500">Choose a platform, open a channel, and follow every post sent there.</p></div><div className="flex gap-2"><button disabled={busy} onClick={() => void refresh()} className="btn btn-quiet">{busy ? 'Working…' : 'Refresh data'}</button><Link to="/publishing" className="btn btn-primary">Connect accounts</Link></div></header>
    {error && <div role="alert" className="mb-4 rounded-xl border border-rose-400/20 bg-rose-400/[0.05] p-3 text-sm text-rose-200">{error}</div>}
    {message && <div role="status" className="mb-4 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] p-3 text-sm text-emerald-200">{message}</div>}
    <section className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#111114] p-4">
      <div><p className="text-sm font-semibold">Hands-free publishing</p><p className="mt-1 text-xs text-zinc-500">{automation.enabled ? 'Automation is enabled. New jobs follow your publishing settings.' : 'Automation is paused. New clips stay available for review.'}</p></div>
      <button disabled={busy} onClick={() => void toggleAutomation()} className={'rounded-lg border px-4 py-2 text-xs font-bold ' + (automation.enabled ? 'border-amber-400/25 bg-amber-400/[0.07] text-amber-200' : 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200')}>{automation.enabled ? 'Pause automation' : 'Resume automation'}</button>
    </section>
    <section className="mb-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-bold">Destination routing</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-500">Choose all selected channels, one random channel per clip, or match the AI metadata category to a channel rule. Unmatched categories use the default channels selected in Publishing setup.</p></div><select aria-label="Destination routing mode" value={automation.routing_mode} disabled={busy} onChange={(event) => void saveRouting({ ...automation, routing_mode: event.target.value as Settings['automation']['routing_mode'] })} className="rounded-lg border border-white/[0.08] bg-[#09090b] px-3 py-2 text-xs text-white"><option value="all_selected">Send to all selected accounts</option><option value="random_one">Choose one selected account randomly</option><option value="match_category">Route by metadata category</option></select></div>
      {automation.routing_mode === 'match_category' && <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]"><div className="rounded-xl border border-white/[0.06] bg-black/15 p-3"><label className="text-[11px] font-semibold text-zinc-400">Exact category text<input value={routeCategory} onChange={(event) => setRouteCategory(event.target.value)} placeholder="Education, Gaming, Podcast..." className="mt-1.5 block w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-xs text-white" /></label><p className="mt-2 text-[10px] text-zinc-600">Match uses the category generated for each clip, ignoring letter case.</p></div><div className="rounded-xl border border-white/[0.06] bg-black/15 p-3"><p className="text-[11px] font-semibold text-zinc-400">Send matching clips to</p><div className="mt-2 flex flex-wrap gap-2">{accounts.filter((item) => item.enabled && item.status === 'connected' && item.platform !== 'tiktok').map((item) => <label key={item.id} className="flex items-center gap-1.5 rounded-lg border border-white/[0.07] px-2 py-1.5 text-[10px] text-zinc-300"><input type="checkbox" checked={routeAccounts.includes(item.id)} onChange={(event) => setRouteAccounts((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id))} className="accent-violet-500" />{item.name}</label>)}</div><button type="button" disabled={busy || !routeCategory.trim() || !routeAccounts.length} onClick={() => void saveCategoryRoute()} className="btn btn-primary mt-3">Save category route</button></div><div className="lg:col-span-2 space-y-2">{Object.entries(automation.category_routes).map(([category, ids]) => <div key={category} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.05] px-3 py-2 text-xs"><span className="font-semibold text-violet-200">{category}</span><span className="flex-1 text-zinc-400">{ids.map((id) => accounts.find((item) => item.id === id)?.name ?? 'Disconnected account').join(', ')}</span><button type="button" disabled={busy} onClick={() => deleteCategoryRoute(category)} className="text-rose-300 hover:text-rose-200">Remove rule</button></div>)}</div></div>}
    </section>
    <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Social platforms">{PLATFORMS.map((item) => <button key={item.id} role="tab" aria-selected={platform === item.id} onClick={() => { setPlatform(item.id); setAccountId('') }} className={'flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition ' + (platform === item.id ? 'border-violet-400/30 bg-violet-500/[0.12] text-white' : 'border-white/[0.07] bg-[#111114] text-zinc-400 hover:text-white')}><span className="grid size-6 place-items-center rounded-md bg-white/[0.07] text-[9px] font-black">{item.mark}</span>{item.name}<span className="text-zinc-600">{accounts.filter((a) => a.platform === item.id).length}</span></button>)}</div>
    <div className="grid gap-5 xl:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="rounded-2xl border border-white/[0.07] bg-[#111114] p-4"><div className="mb-3 flex items-center justify-between"><h2 className="text-xs font-bold uppercase tracking-wide text-zinc-400">{PLATFORMS.find((item) => item.id === platform)?.name} accounts</h2><span className="text-[10px] text-emerald-300">{connectedCount} connected</span></div>
        <button onClick={() => setAccountId('')} className={'mb-2 w-full rounded-lg border px-3 py-2.5 text-left text-xs font-semibold ' + (!accountId ? 'border-violet-400/25 bg-violet-500/[0.08] text-white' : 'border-white/[0.06] text-zinc-400')}>All accounts <span className="float-right">{platformPosts.length}</span></button>
        <div className="space-y-1">{platformAccounts.map((item) => { const count = posts.filter((post) => post.account_id === item.id && !post.dry_run).length; return <button key={item.id} onClick={() => setAccountId(item.id)} className={'w-full rounded-lg border px-3 py-2.5 text-left ' + (accountId === item.id ? 'border-violet-400/25 bg-violet-500/[0.08]' : 'border-transparent hover:bg-white/[0.035]')}><span className="flex items-center justify-between gap-2"><span className="truncate text-xs font-semibold text-zinc-200">{item.name}</span><span className="text-[10px] text-zinc-500">{count}</span></span><span className={'mt-1 block text-[10px] ' + (item.status === 'connected' && item.enabled ? 'text-emerald-300' : 'text-amber-300')}>{item.enabled ? item.status : 'disabled'}</span></button> })}</div>
        {!platformAccounts.length && <div className="mt-3 rounded-lg border border-dashed border-white/10 p-3 text-xs leading-5 text-zinc-500">No accounts connected on this platform yet. Use Connect accounts to authorize one.</div>}
      </aside>
      <section className="min-w-0 rounded-2xl border border-white/[0.07] bg-[#111114] p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-violet-300">{selectedAccount ? 'Channel / page' : 'Platform overview'}</p><h2 className="mt-1 text-lg font-bold text-white">{selectedAccount?.name ?? (PLATFORMS.find((item) => item.id === platform)?.name + ' activity')}</h2><p className="mt-1 text-xs text-zinc-500">{selectedAccount ? selectedAccount.username || selectedAccount.status : platformAccounts.length + ' account(s) · ' + platformPosts.length + ' post(s)'}</p></div>
          <div className="flex rounded-lg border border-white/[0.07] p-1">{(['accounts', 'calendar', 'performance'] as View[]).map((item) => <button key={item} onClick={() => setView(item)} className={'rounded-md px-2.5 py-1.5 text-[10px] font-semibold capitalize ' + (view === item ? 'bg-white/[0.09] text-white' : 'text-zinc-500')}>{item}</button>)}</div>
        </div>
        {view === 'performance' ? <div><div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">{['views', 'likes', 'comments', 'shares'].map((key) => { const value = snapshots.reduce((total, row) => total + (row[key as keyof typeof row] as number || 0), 0); return <div key={key} className="rounded-xl border border-white/[0.06] p-3"><p className="text-[10px] uppercase text-zinc-500">{key}</p><p className="mt-1 text-xl font-semibold">{value.toLocaleString()}</p></div> })}</div><p className="mb-3 text-[11px] text-zinc-500">Metrics reported by the connected provider. Missing platform metrics are not estimated.</p>{snapshots.length ? <div className="space-y-2">{snapshots.map((row, index) => <div key={row.title + index} className="flex flex-wrap justify-between gap-2 rounded-lg border border-white/[0.05] p-3 text-xs"><span className="min-w-0 flex-1 truncate text-zinc-200">{row.title || 'Untitled post'} · {row.account_name}</span><span className="text-zinc-500">{row.views ?? '—'} views · {row.likes ?? '—'} likes · {row.comments ?? '—'} comments</span></div>)}</div> : <Empty text="No performance snapshots are available for this platform yet." />}</div>
          : view === 'calendar' ? <div><p className="mb-3 text-xs text-zinc-500">Scheduled posts grouped by their local publish date.</p>{scheduled.length ? <div className="space-y-4">{Object.entries(scheduled.reduce<Record<string, PublishingJob[]>>((groups, post) => { const day = post.schedule_time ? new Date(post.schedule_time).toLocaleDateString() : 'Unscheduled'; (groups[day] ??= []).push(post); return groups }, {})).sort(([a], [b]) => a.localeCompare(b)).map(([day, rows]) => <section key={day}><h3 className="mb-2 text-xs font-bold text-violet-200">{day}</h3><div className="space-y-2">{rows.map((post) => <PostCard key={post.id} post={post} busy={busy} onRetry={retry} />)}</div></section>)}</div> : <Empty text="No scheduled posts here yet. Schedule one from the publishing review." />}</div>
          : <div><div className="mb-3 grid gap-2 sm:grid-cols-[1fr_170px]"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search posts and channels" className="rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-xs text-white" /><select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-white/[0.08] bg-[#09090b] px-3 py-2 text-xs text-white"><option value="all">All statuses</option>{['published', 'scheduled', 'failed', 'publishing', 'queued'].map((item) => <option key={item}>{item}</option>)}</select></div>
            {filteredPosts.length ? <div className="space-y-2">{filteredPosts.map((post) => <PostCard key={post.id} post={post} busy={busy} onRetry={retry} />)}</div> : <Empty text="No posts match this account and filter. Your clip history stays in the library." />}
          </div>}
      </section>
    </div>
  </div>
}

function PostCard({ post, busy, onRetry }: { post: PublishingJob; busy: boolean; onRetry: (post: PublishingJob) => void }) {
  return <article className="rounded-xl border border-white/[0.06] bg-black/15 p-3"><div className="flex flex-wrap items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-400/[0.08] text-[10px] font-bold text-violet-200">{post.platform.slice(0, 2).toUpperCase()}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-zinc-100">{post.title || 'Untitled post'}</p><p className="mt-1 text-[11px] text-zinc-500">{post.account_name} · {post.account_username || post.platform} · {post.schedule_time ? 'Scheduled ' + new Date(post.schedule_time).toLocaleString() : new Date(post.created_at).toLocaleString()}</p>{post.error && <p className="mt-2 text-xs text-rose-300">{post.error}</p>}</div><span className={'rounded-full px-2.5 py-1 text-[10px] font-semibold ' + (post.status === 'published' ? 'bg-emerald-400/10 text-emerald-300' : post.status === 'failed' ? 'bg-rose-400/10 text-rose-300' : 'bg-violet-400/10 text-violet-200')}>{post.dry_run ? 'Dry run' : post.status}</span></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="line-clamp-2 flex-1 text-[11px] leading-5 text-zinc-500">{post.description || 'No description'} {post.hashtags?.length ? post.hashtags.map((tag) => '#' + tag).join(' ') : ''}</p>{post.status === 'failed' && !post.dry_run && <button disabled={busy} onClick={() => onRetry(post)} className="btn btn-quiet">Retry failed post</button>}</div></article>
}
function Empty({ text }: { text: string }) { return <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-zinc-500">{text}</div> }
