import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { api, formatDuration, type Clip, type Job, type PublishingJob, type Settings, type SocialAccount } from '../api'

type ClipRow = { job: Job; clip: Clip }

export function Home() {
  const [jobs, setJobs] = useState<Job[]>([])
  const [clips, setClips] = useState<ClipRow[]>([])
  const [accounts, setAccounts] = useState<SocialAccount[]>([])
  const [posts, setPosts] = useState<PublishingJob[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void Promise.all([api.listJobs(30), api.socialAccounts(), api.publishingJobs(), api.getSettings()])
      .then(async ([jobRows, accountRows, postRows, currentSettings]) => {
        const clipRows = await Promise.all(jobRows.slice(0, 12).map(async (job) => {
          const items = await api.listClips(job.id).catch(() => [])
          return items.map((clip) => ({ job, clip }))
        }))
        if (!active) return
        setJobs(jobRows)
        setAccounts(accountRows)
        setPosts(postRows)
        setSettings(currentSettings)
        setClips(clipRows.flat().slice(0, 12))
      })
      .catch((reason: unknown) => active && setError(reason instanceof Error ? reason.message : 'Dashboard could not load.'))
    return () => { active = false }
  }, [])

  const counts = useMemo(() => ({
    active: jobs.filter((job) => ['queued', 'running'].includes(job.status)).length,
    review: posts.filter((post) => ['needs_review', 'queued'].includes(post.status) && !post.dry_run).length,
    scheduled: posts.filter((post) => post.status === 'scheduled').length,
    published: posts.filter((post) => post.status === 'published').length,
  }), [jobs, posts])
  const connected = accounts.filter((account) => account.enabled && account.status === 'connected')
  const autoTargets = connected.filter((account) => settings?.automation.account_ids.includes(account.id))

  return <div className="mx-auto max-w-[1320px]">
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">StomstunnerStudio / Overview</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[42px]">Your studio</h1><p className="mt-2 text-sm text-zinc-400">Clips, publishing and channel activity in one place.</p></div>
      <div className="flex gap-2"><Link to="/history" className="btn btn-quiet">Open library</Link><Link to="/create" className="btn btn-primary">＋ New video</Link></div>
    </header>
    {error && <div role="alert" className="mb-5 rounded-xl border border-rose-400/20 bg-rose-400/[0.05] p-4 text-sm text-rose-200">{error} <button className="ml-2 underline" onClick={() => window.location.reload()}>Reload</button></div>}
    <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Stat label="Jobs in progress" value={counts.active} note="Rendering or queued" />
      <Stat label="Review queue" value={counts.review} note="Posts waiting for a decision" />
      <Stat label="Scheduled" value={counts.scheduled} note="Ready for their publish time" />
      <Stat label="Published" value={counts.published} note="Tracked posts" />
    </section>
    <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,.8fr)]">
      <section className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="mb-4 flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold text-white">Recent clips</h2><p className="mt-1 text-xs text-zinc-500">Generated videos and their publishing state.</p></div><Link to="/history" className="text-xs font-semibold text-violet-300 hover:text-white">View all →</Link></div>
        {clips.length ? <div className="space-y-2">{clips.slice(0, 8).map(({ job, clip }) => {
          const clipPosts = posts.filter((post) => post.clip_id === clip.id && !post.dry_run)
          const postedTo = clipPosts.map((post) => post.account_name).filter(Boolean)
          return <Link to={'/jobs/' + job.id + '/clips?clip_id=' + clip.id} key={clip.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.06] bg-black/15 p-3 transition hover:border-violet-400/30">
            <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-400/10 text-violet-200">▶</div>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-zinc-100">{clip.metadata?.title || clip.title || 'Untitled clip'}</p><p className="mt-1 truncate text-[11px] text-zinc-500">{job.source?.title || job.source?.filename || 'Video source'}</p></div>
            <span className="rounded-full border border-white/[0.08] px-2 py-1 text-[10px] text-zinc-400">{formatDuration(clip.duration_s)}</span>
            <span className={'max-w-48 truncate rounded-full px-2.5 py-1 text-[10px] ' + (clipPosts.some((post) => post.status === 'published') ? 'bg-emerald-400/10 text-emerald-300' : 'bg-zinc-800 text-zinc-400')}>{postedTo.length ? postedTo.join(', ') : 'Not posted'}</span>
          </Link>
        })}</div> : <Empty title="No clips yet" body="Start a video job and your generated clips will appear here." action="Create first video" to="/create" />}
      </section>
      <div className="space-y-5">
        <section className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
          <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-bold">Connected destinations</h2><p className="mt-1 text-xs text-zinc-500">Accounts posts can be sent to.</p></div><Link to="/social" className="text-xs font-semibold text-violet-300">Manage</Link></div>
          {connected.length ? <div className="space-y-2">{connected.slice(0, 6).map((account) => <Link to="/social" key={account.id} className="flex items-center gap-3 rounded-lg border border-white/[0.05] p-2.5 hover:border-white/15"><span className="grid size-8 place-items-center rounded-lg bg-white/[0.05] text-[10px] font-bold uppercase">{account.platform.slice(0, 2)}</span><span className="min-w-0 flex-1 truncate text-xs font-semibold">{account.name}</span><span className="text-[10px] text-emerald-300">Connected</span></Link>)}</div> : <Empty title="Connect a channel" body="Link an account before choosing post destinations." action="Open social workspace" to="/social" />}
        </section>
        <section className="rounded-2xl border border-violet-400/15 bg-gradient-to-br from-violet-500/[0.08] to-cyan-500/[0.03] p-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-violet-300">Quick actions</p>
          <div className="mt-3 grid gap-2"><Link to="/create" className="btn btn-primary">Create clips from a video</Link><Link to="/social" className="btn btn-quiet">Review social queue</Link><Link to="/publishing" className="btn btn-quiet">Publishing setup</Link></div>
        </section>
        <section className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
          <div className="flex items-center justify-between gap-2"><div><h2 className="text-sm font-bold">Automation destinations</h2><p className="mt-1 text-xs text-zinc-500">Where eligible clips are set to go.</p></div><Link to="/social" className="text-xs font-semibold text-violet-300">Edit</Link></div>
          {autoTargets.length ? <div className="mt-3 flex flex-wrap gap-2">{autoTargets.map((account) => <span key={account.id} className="rounded-full border border-violet-400/15 bg-violet-400/[0.06] px-2.5 py-1.5 text-[10px] text-violet-100">{account.name} · {account.platform}</span>)}</div> : <p className="mt-3 text-xs text-zinc-500">No automatic destination selected. Choose channels in Publishing setup.</p>}
        </section>
      </div>
    </div>
  </div>
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return <article className="rounded-xl border border-white/[0.07] bg-[#111114] p-4"><p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-zinc-500">{label}</p><p className="mt-2 text-3xl font-semibold tracking-tight text-white">{value}</p><p className="mt-1 text-[11px] text-zinc-600">{note}</p></article>
}
function Empty({ title, body, action, to }: { title: string; body: string; action: string; to: string }) {
  return <div className="rounded-xl border border-dashed border-white/[0.1] p-5"><p className="text-sm font-semibold text-zinc-300">{title}</p><p className="mt-1 text-xs leading-5 text-zinc-500">{body}</p><Link to={to} className="mt-3 inline-block text-xs font-semibold text-violet-300">{action} →</Link></div>
}
