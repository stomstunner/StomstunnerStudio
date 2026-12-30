import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { api, formatDuration, type Clip, type Job, type PublishingJob } from '../api'
import { ErrorNote } from '../components/ErrorNote'

export function History() {
  const [jobs, setJobs] = useState<Job[]>([])
  const [clips, setClips] = useState<Record<string, Clip[]>>({})
  const [posts, setPosts] = useState<PublishingJob[]>([])
  const [error, setError] = useState<Error | null>(null)
  const [busyJob, setBusyJob] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [refreshing, setRefreshing] = useState(false)
  const knownStatuses = useRef<Record<string, string>>({})

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      const [items, publishJobs] = await Promise.all([api.listJobs(100), api.publishingJobs()])
      const entries = await Promise.all(
        items.map(async (job) => [job.id, await api.listClips(job.id).catch(() => [])] as const),
      )
      setJobs(items)
      setPosts(publishJobs)
      setClips(Object.fromEntries(entries))
      knownStatuses.current = Object.fromEntries(items.map((job) => [job.id, job.status]))
      setError(null)
    } catch (err) {
      setError(err as Error)
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void load()
    const poll = window.setInterval(() => {
      void api.listJobs(100).then((items) => {
        if (!active) return
        const newlyDone = items.filter((job) => job.status === 'done' && knownStatuses.current[job.id] !== 'done')
        knownStatuses.current = Object.fromEntries(items.map((job) => [job.id, job.status]))
        setJobs(items)
        for (const job of newlyDone) void api.listClips(job.id).then((items) => active && setClips((old) => ({ ...old, [job.id]: items }))).catch(() => undefined)
      }).catch(() => undefined)
    }, 3000)
    return () => {
      active = false
      window.clearInterval(poll)
    }
  }, [load])

  const perform = useCallback(async (job: Job, action: 'pause' | 'resume' | 'cancel' | 'delete') => {
    setError(null)
    setBusyJob(job.id)
    try {
      if (action === 'delete') {
        const clipIds = new Set((clips[job.id] ?? []).map((clip) => clip.id))
        await api.deleteJob(job.id)
        setJobs((items) => items.filter((item) => item.id !== job.id))
        setClips((items) => {
          const next = { ...items }
          delete next[job.id]
          return next
        })
        setPosts((items) => items.filter((post) => !clipIds.has(post.clip_id)))
      } else {
        const updated = action === 'pause'
          ? await api.pauseJob(job.id)
          : action === 'resume'
            ? await api.resumeJob(job.id)
            : await api.cancelJob(job.id)
        setJobs((items) => items.map((item) => item.id === job.id ? updated : item))
      }
    } catch (err) {
      setError(err as Error)
    } finally {
      setBusyJob(null)
    }
  }, [clips])

  const filteredJobs = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return [...jobs]
      .filter((job) => {
        const jobClips = clips[job.id] ?? []
        const matchesQuery = !needle || [job.source?.title, job.source?.channel, job.source?.filename, ...jobClips.flatMap((clip) => [clip.title, clip.metadata?.title, clip.metadata?.hook, ...(clip.metadata?.hashtags ?? [])])].some((value) => String(value ?? '').toLowerCase().includes(needle))
        const matchesStatus = statusFilter === 'all' || (statusFilter === 'attention' ? ['failed', 'paused', 'cancelled'].includes(job.status) : statusFilter === 'active' ? ['queued', 'running'].includes(job.status) : job.status === statusFilter)
        return matchesQuery && matchesStatus
      })
      .sort((a, b) => sortOrder === 'newest' ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at))
  }, [clips, jobs, query, sortOrder, statusFilter])

  const counts = useMemo(() => ({
    total: jobs.length,
    active: jobs.filter((job) => ['queued', 'running'].includes(job.status)).length,
    completed: jobs.filter((job) => job.status === 'done').length,
    clips: Object.values(clips).reduce((total, items) => total + items.length, 0),
  }), [clips, jobs])

  return (
    <div className="mx-auto max-w-[1320px]">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">Workspace / Library</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[40px]">Your library</h1>
          <p className="mt-2 text-sm text-zinc-500">Find a project, check its processing, open clips, and manage old jobs.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={refreshing} className="rounded-lg border border-white/[0.09] px-3.5 py-2.5 text-xs font-semibold text-zinc-300 transition hover:border-violet-400/40 hover:text-white disabled:opacity-50">
          {refreshing ? 'Refreshing…' : 'Refresh library'}
        </button>
      </header>

      {error && <div className="mb-5"><ErrorNote error={error} onDismiss={() => setError(null)} /></div>}

      <section aria-label="Library summary" className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SummaryCard label="Projects" value={counts.total} detail="Video jobs in your library" />
        <SummaryCard label="In progress" value={counts.active} detail="Queued or processing now" accent="text-violet-300" />
        <SummaryCard label="Completed" value={counts.completed} detail="Ready to review or publish" accent="text-emerald-300" />
        <SummaryCard label="Generated clips" value={counts.clips} detail="Across loaded projects" accent="text-cyan-300" />
      </section>

      {jobs.length > 0 && <section className="mb-5 grid gap-3 rounded-2xl border border-white/[0.07] bg-[#111114] p-3 sm:grid-cols-[minmax(0,1fr)_180px_160px] sm:p-4">
        <label className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500">Search library
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Project, channel, clip title, hashtag…" className="mt-1.5 block w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm normal-case tracking-normal text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-violet-400/60" />
        </label>
        <label className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500">Show
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-white/[0.08] bg-[#0b0b0f] px-3 py-2.5 text-sm normal-case tracking-normal text-zinc-200 outline-none focus:border-violet-400/60">
            <option value="all">All projects</option><option value="active">In progress</option><option value="done">Completed</option><option value="attention">Needs attention</option>
          </select>
        </label>
        <label className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500">Sort by
          <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as 'newest' | 'oldest')} className="mt-1.5 block w-full rounded-lg border border-white/[0.08] bg-[#0b0b0f] px-3 py-2.5 text-sm normal-case tracking-normal text-zinc-200 outline-none focus:border-violet-400/60">
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          </select>
        </label>
      </section>}

      {jobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.09] bg-white/[0.02] px-6 py-16 text-center">
          <p className="text-sm font-semibold text-zinc-300">Your library is ready</p>
          <p className="mt-2 text-xs text-zinc-500">Create a project from a YouTube link or a video on your computer.</p>
          <Link to="/" className="mt-5 inline-flex rounded-lg bg-violet-500 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-400">Create a video project</Link>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.09] bg-white/[0.02] px-6 py-12 text-center">
          <p className="text-sm font-semibold text-zinc-300">No matching projects</p>
          <p className="mt-2 text-xs text-zinc-500">Change the search or status filter to see more of your library.</p>
          <button onClick={() => { setQuery(''); setStatusFilter('all') }} className="mt-4 text-xs font-semibold text-violet-300 hover:text-violet-200">Clear filters</button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredJobs.map((job) => {
            const jobClips = clips[job.id] ?? []
            const exportCount = jobClips.reduce((total, clip) => total + clip.exports.length, 0)
            const jobPosts = posts.filter((post) => jobClips.some((clip) => clip.id === post.clip_id) && !post.dry_run)
            const publishedCount = jobPosts.filter((post) => post.status === 'published').length
            const active = job.status === 'running' || job.status === 'queued'
            const complete = job.status === 'done'
            return (
              <article key={job.id} className="overflow-hidden rounded-2xl border border-white/[0.075] bg-[#111114] shadow-[0_12px_36px_rgba(0,0,0,0.14)]">
                <div className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={job.status} />
                        {job.source?.type && <span className="rounded-full border border-white/[0.07] px-2.5 py-1 text-[10px] uppercase tracking-wide text-zinc-500">{job.source.type === 'youtube' ? 'YouTube source' : 'Local upload'}</span>}
                      </div>
                      <h2 className="mt-3 break-words text-base font-semibold leading-snug text-zinc-100 sm:text-lg">{job.source?.title || 'Untitled project'}</h2>
                      <p className="mt-1 truncate text-xs text-zinc-500">{job.source?.channel || job.source?.filename || 'Source details unavailable'}</p>
                    </div>
                    <Link to={complete ? `/jobs/${job.id}/clips` : `/jobs/${job.id}`} className="shrink-0 rounded-lg border border-white/[0.1] px-3.5 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-violet-400/50 hover:text-white">
                      {complete ? 'Open clips' : 'Job details'} <span aria-hidden="true">↗</span>
                    </Link>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/[0.06] pt-3 text-xs text-zinc-500">
                    <span>{job.source ? formatDuration(job.source.duration_s) : 'Duration unavailable'} source</span>
                    <span>{jobClips.length} clip{jobClips.length === 1 ? '' : 's'}</span>
                    <span>{exportCount} export{exportCount === 1 ? '' : 's'}</span>
                    <span>{publishedCount} published</span>
                    <span>{new Date(job.created_at).toLocaleString()}</span>
                  </div>

                  {active && <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-xs"><span className="truncate text-zinc-400">{job.current_stage || (job.status === 'queued' ? 'Waiting in queue' : 'Processing video')}</span><span className="numeric shrink-0 text-violet-300">{Math.round(job.progress * 100)}%</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]"><div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-[width] duration-500" style={{ width: `${Math.max(2, Math.min(100, job.progress * 100))}%` }} /></div>
                  </div>}
                  {job.error && <p className="mt-3 rounded-lg border border-rose-400/15 bg-rose-400/[0.04] px-3 py-2 text-xs leading-5 text-rose-200">{job.error}</p>}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] bg-black/[0.12] px-4 py-3 sm:px-5">
                  <p className="text-[11px] text-zinc-600">{active ? 'Control this job' : complete ? 'Project actions' : 'Review or clean up this project'}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {active && <ActionButton disabled={busyJob === job.id} onClick={() => void perform(job, 'pause')}>Pause</ActionButton>}
                    {(job.status === 'paused' || job.status === 'failed' || job.status === 'cancelled') && <ActionButton disabled={busyJob === job.id} onClick={() => void perform(job, 'resume')} primary>{job.status === 'paused' ? 'Resume' : 'Retry job'}</ActionButton>}
                    {(active || job.status === 'paused') && <ActionButton disabled={busyJob === job.id} onClick={() => void perform(job, 'cancel')}>Cancel</ActionButton>}
                    <ActionButton disabled={busyJob === job.id || job.status === 'running'} onClick={() => { if (window.confirm('Delete this project, its clips and local exports? Published posts on your channels will not be removed.')) void perform(job, 'delete') }} danger title={job.status === 'running' ? 'Cancel the active job before deleting it.' : 'Delete project and local files'}>
                      {busyJob === job.id ? 'Working…' : 'Delete project'}
                    </ActionButton>
                  </div>
                </div>

                {!active && jobClips.length > 0 && <div className="border-t border-white/[0.06] p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-xs font-semibold text-zinc-200">{complete ? 'Clip outputs' : 'Clips created before this job stopped'}</h3><p className="mt-0.5 text-[11px] text-zinc-600">Quick links to your first {Math.min(jobClips.length, 6)} clips</p></div>{jobClips.length > 6 && <Link to={`/jobs/${job.id}/clips`} className="text-xs font-semibold text-violet-300 hover:text-violet-200">View all {jobClips.length} clips →</Link>}</div>
                  <div className="grid min-w-0 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {jobClips.slice(0, 6).map((clip) => {
                      const clipPosts = posts.filter((post) => post.clip_id === clip.id && !post.dry_run)
                      const metadataLabel = clip.metadata?.hashtags?.slice(0, 3).map((tag) => `#${tag}`).join(' ') || clip.metadata?.hook || 'Add publishing metadata'
                      return <Link key={clip.id} to={`/jobs/${job.id}/clips?clip_id=${clip.id}`} className="group min-w-0 rounded-xl border border-white/[0.07] bg-black/20 p-3 transition hover:border-violet-400/40 hover:bg-violet-500/[0.035] focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-400">
                        <div className="flex min-w-0 items-start justify-between gap-3"><p className="min-w-0 break-words text-sm font-semibold leading-snug text-zinc-200 group-hover:text-white">{clip.metadata?.title || clip.title || 'Untitled clip'}</p><span className="numeric shrink-0 rounded-md bg-violet-400/[0.08] px-2 py-1 text-[10px] text-violet-200">{clip.score}</span></div>
                        <p className="mt-2 truncate text-[11px] text-zinc-500">{metadataLabel}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5"><MetricChip>{formatDuration(clip.duration_s)}</MetricChip><MetricChip>{clip.ratio}</MetricChip><MetricChip>{clip.exports.length} export{clip.exports.length === 1 ? '' : 's'}</MetricChip><MetricChip>{clipPosts.length ? `${clipPosts.filter((post) => post.status === 'published').length}/${clipPosts.length} published` : 'Not published'}</MetricChip></div>
                      </Link>
                    })}
                  </div>
                </div>}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SummaryCard({ label, value, detail, accent = 'text-white' }: { label: string; value: number; detail: string; accent?: string }) {
  return <article className="rounded-xl border border-white/[0.07] bg-[#111114] px-4 py-3.5"><p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{label}</p><p className={`mt-2 text-2xl font-semibold tracking-tight ${accent}`}>{value.toLocaleString()}</p><p className="mt-1 text-[11px] text-zinc-600">{detail}</p></article>
}

function StatusBadge({ status }: { status: string }) {
  const palette = status === 'done' ? 'border-emerald-400/15 bg-emerald-400/[0.07] text-emerald-300' : ['failed', 'cancelled'].includes(status) ? 'border-rose-400/15 bg-rose-400/[0.07] text-rose-300' : status === 'paused' ? 'border-amber-400/15 bg-amber-400/[0.07] text-amber-200' : 'border-violet-400/15 bg-violet-400/[0.07] text-violet-200'
  const label = status === 'done' ? 'Completed' : status === 'failed' ? 'Failed' : status === 'cancelled' ? 'Cancelled' : status === 'paused' ? 'Paused' : status === 'queued' ? 'In queue' : status === 'running' ? 'Processing' : status
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${palette}`}><span className="size-1.5 rounded-full bg-current" />{label}</span>
}

function MetricChip({ children }: { children: React.ReactNode }) {
  return <span className="whitespace-nowrap rounded-md border border-white/[0.06] px-2 py-1 text-[10px] text-zinc-400">{children}</span>
}

function ActionButton({
  children,
  onClick,
  disabled,
  primary = false,
  danger = false,
  title,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  primary?: boolean
  danger?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
        primary
          ? 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
          : danger
            ? 'border-rose-400/15 text-rose-300 hover:border-rose-400/40 hover:bg-rose-400/[0.06]'
            : 'border-white/[0.08] text-zinc-400 hover:border-white/[0.16] hover:text-white'
      }`}
    >
      {children}
    </button>
  )
}
