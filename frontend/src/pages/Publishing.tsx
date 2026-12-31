import { useCallback, useEffect, useMemo, useState } from 'react'

import { api, type AccountPost, type Clip, type ClipMetadata, type ExportRecord, type Job, type PublishingJob, type Settings, type SocialAccount, type SocialPlatform, type ZernioProfile } from '../api'

const PLATFORMS: { id: SocialPlatform; label: string }[] = [
  { id: 'youtube', label: 'YouTube' }, { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' }, { id: 'tiktok', label: 'TikTok' },
  { id: 'x', label: 'X / Twitter' }, { id: 'linkedin', label: 'LinkedIn' },
]
const PLATFORM_SETUP: Record<SocialPlatform, string> = {
  youtube: 'Google se sign in karke jis YouTube channel par aapko access hai, woh select karein. Har channel ke liye Connect again karein.',
  instagram: 'Instagram Creator/Business account chahiye, aam taur par Facebook Page se linked. OAuth mein sahi Instagram account choose karein.',
  facebook: 'Facebook login karke apna Page choose karein. Aapke login ko Page par content publish karne ki permission honi chahiye.',
  tiktok: 'TikTok login karke account authorize karein. Har TikTok account ko alag se connect karein; publish ke waqt privacy/consent confirm hoga.',
  x: 'X/Twitter login se account authorize karein. Alag X handles ke liye Connect again karein.',
  linkedin: 'LinkedIn login karke apna profile ya managed Page choose karein. Har destination ko alag authorize karein.',
}
const emptyMetadata = (clipId = ''): ClipMetadata => ({
  clip_id: clipId, title: '', youtube_description: '', captions: {}, hashtags: [], hook: '',
  category: '', thumbnail_keywords: [], posting_time_category: '', privacy: { youtube: 'unlisted' },
  approved: false, updated_at: '',
})

interface ExportOption { clip: Clip; export: ExportRecord; job: Job }

export function Publishing() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([])
  const [profiles, setProfiles] = useState<ZernioProfile[]>([])
  const [hasKey, setHasKey] = useState(false)
  const [jobs, setJobs] = useState<Job[]>([])
  const [clipsByJob, setClipsByJob] = useState<Record<string, Clip[]>>({})
  const [queue, setQueue] = useState<PublishingJob[]>([])
  const [automation, setAutomation] = useState<Settings['automation']>({ enabled: false, mode: 'review', account_ids: [], routing_mode: 'all_selected', category_routes: {}, rights_confirmed: false })
  const [analytics, setAnalytics] = useState<{ totals: Record<string, number>; posts_tracked: number; snapshots: Array<{ publishing_job_id: string; title: string; platform: string; account_name: string; views: number | null; likes: number | null; comments: number | null; shares: number | null; reach: number | null; fetched_at: string }> } | null>(null)
  const [automationRuns, setAutomationRuns] = useState<Array<{ id: string; job_id: string; clip_id: string; title: string; status: string; detail: string; updated_at: string }>>([])
  const [exportQuality, setExportQuality] = useState<{ status: string; checks: Array<{ name: string; passed: boolean; detail: string }> } | null>(null)
  const [selectedExport, setSelectedExport] = useState('')
  const [metadata, setMetadata] = useState<ClipMetadata>(emptyMetadata())
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [schedule, setSchedule] = useState('')
  const [publishNow, setPublishNow] = useState(true)
  const [dryRun, setDryRun] = useState(true)
  const [approved, setApproved] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [platform, setPlatform] = useState<SocialPlatform>('youtube')
  const [accountPlatform, setAccountPlatform] = useState<SocialPlatform>('youtube')
  const [profileId, setProfileId] = useState('')
  const [search, setSearch] = useState('')
  const [manual, setManual] = useState({ name: '', username: '', zernio_account_id: '', zernio_profile_id: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [status, localAccounts, postJobs, allJobs, settings, postAnalytics, runs] = await Promise.all([
        api.publishingStatus(), api.socialAccounts(), api.publishingJobs(), api.listJobs(50), api.getSettings(), api.publishingAnalytics(), api.automationRuns(),
      ])
      setHasKey(status.zernio_key_present)
      setAccounts(localAccounts)
      setQueue(postJobs)
      setJobs(allJobs)
      setAutomation(settings.automation)
      setAnalytics(postAnalytics)
      setAutomationRuns(runs)
      const entries = await Promise.all(allJobs.map(async (job) => [job.id, await api.listClips(job.id).catch(() => [])] as const))
      setClipsByJob(Object.fromEntries(entries))
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load publishing data.') }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!hasKey) return
    const timer = window.setInterval(() => { void api.refreshPublishing().then(setQueue).catch(() => {}) }, 15000)
    return () => window.clearInterval(timer)
  }, [hasKey])

  const exports = useMemo<ExportOption[]>(() => jobs.flatMap((job) => (clipsByJob[job.id] ?? []).flatMap((clip) =>
    clip.exports.map((exp) => ({ clip, export: exp, job })))), [clipsByJob, jobs])
  const activeExport = exports.find((item) => item.export.id === selectedExport)
  const visibleAccounts = accounts.filter((a) => `${a.name} ${a.username} ${a.platform}`.toLowerCase().includes(search.toLowerCase()))
  const platformCounts = Object.fromEntries(PLATFORMS.map((item) => [item.id, accounts.filter((account) => account.platform === item.id && account.status !== 'removed').length])) as Record<SocialPlatform, number>
  const tiktokSelected = selectedAccounts.some((id) => accounts.some((account) => account.id === id && account.platform === 'tiktok'))

  useEffect(() => {
    const clipId = new URLSearchParams(window.location.search).get('clip_id')
    const match = clipId && exports.find((item) => item.clip.id === clipId)
    if (match) setSelectedExport(match.export.id)
  }, [exports])

  useEffect(() => {
    if (!activeExport) { setMetadata(emptyMetadata()); return }
    void api.getClipMetadata(activeExport.clip.id).then(setMetadata).catch(() => setMetadata(emptyMetadata(activeExport.clip.id)))
  }, [activeExport?.clip.id])

  useEffect(() => {
    if (!activeExport) { setExportQuality(null); return }
    void api.exportQuality(activeExport.export.id).then(setExportQuality).catch(() => setExportQuality(null))
  }, [activeExport?.export.id])

  useEffect(() => {
    if (!activeExport || selectedAccounts.length) return
    const first = accounts.find((account) => account.platform === accountPlatform && account.enabled && account.status === 'connected')
    if (first) setSelectedAccounts([first.id])
  }, [activeExport?.export.id, accounts, accountPlatform])

  async function action(fn: () => Promise<unknown>, success?: string) {
    setBusy(true); setError(''); setNotice('')
    try { await fn(); if (success) setNotice(success); await load() }
    catch (e) { setError(e instanceof Error ? e.message : 'The request failed.') }
    finally { setBusy(false) }
  }

  async function saveAutomation(next: Settings['automation']) {
    await action(async () => {
      const saved = await api.putSettings({ automation: next })
      setAutomation(saved.automation)
    }, 'Automation settings saved.')
  }

  async function syncAccounts() {
    await action(async () => {
      if (keyInput.trim()) { await api.saveZernioKey(keyInput.trim()); setKeyInput('') }
      const [remoteAccounts, remoteProfiles] = await Promise.all([api.syncSocialAccounts(), api.zernioProfiles()])
      setAccounts(remoteAccounts); setProfiles(remoteProfiles); setHasKey(true)
    }, 'Zernio accounts synced. Only remotely verified accounts are marked connected.')
  }

  async function connectAccount() {
    await action(async () => {
      const { auth_url } = await api.accountConnectUrl(platform, profileId)
      window.open(auth_url, '_blank', 'noopener,noreferrer')
    }, 'Finish the account authorization in the new tab, then sync accounts here.')
  }

  async function addManualAccount() {
    await action(async () => {
      const added = await api.addSocialAccount({ platform, ...manual })
      setAccounts((old) => [...old, added])
      setManual({ name: '', username: '', zernio_account_id: '', zernio_profile_id: '' })
    }, 'Account saved as unverified. Sync with Zernio before live publishing.')
  }

  async function generateMetadata() {
    if (!activeExport) return
    await action(async () => { setMetadata(await api.generateClipMetadata(activeExport.clip.id)); setApproved(false) }, 'Metadata generated. Review every field before approval.')
  }

  async function saveMetadata(nextApproved = approved) {
    if (!activeExport) return
    const saved = await api.saveClipMetadata(activeExport.clip.id, {
      title: metadata.title, youtube_description: metadata.youtube_description,
      captions: metadata.captions, hashtags: metadata.hashtags, hook: metadata.hook,
      category: metadata.category, thumbnail_keywords: metadata.thumbnail_keywords,
      posting_time_category: metadata.posting_time_category, privacy: metadata.privacy,
      approved: nextApproved,
    })
    setMetadata(saved); setApproved(nextApproved); return saved
  }

  async function queuePosts() {
    if (!activeExport) return
    await action(async () => {
      const saved = await saveMetadata(approved)
      if (!saved?.approved) throw new Error('Save and check the metadata approval box before queueing.')
      const scheduleTime = schedule ? new Date(schedule).toISOString() : null
      const result = await api.queuePublishing({ export_id: activeExport.export.id, account_ids: selectedAccounts,
        schedule_time: publishNow ? null : scheduleTime, publish_now: publishNow, dry_run: dryRun, approved: approved })
      setNotice(result.sent ? 'Approved post request sent to Zernio.' : 'Dry run saved. No video or post was sent.')
    })
  }

  const update = <K extends keyof ClipMetadata>(key: K, value: ClipMetadata[K]) => setMetadata((old) => ({ ...old, [key]: value }))

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">Publishing</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[42px]">Accounts and posts</h1>
        <p className="mt-2 text-sm text-zinc-500">YouTube ke 6–7, Instagram ke 10–12, ya jitne accounts provider allow kare: har account ko alag connect karke yahin manage karein.</p>
      </div>

      <aside className="mb-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] p-4 text-xs leading-5 text-amber-100/80">
        YouTube, Instagram, TikTok, Facebook, X and LinkedIn require approved developer apps and authorized account connections. A saved account ID stays unverified until it appears in Zernio account sync. Publishing sends the selected video to Zernio and then the connected platform.
      </aside>
      {error && <p role="alert" className="mb-4 rounded-xl border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-sm text-emerald-200">{notice}</p>}

      <section className="mb-5 rounded-2xl border border-violet-400/20 bg-[#111114] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-bold">Hands-free workflow</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-400">Finished jobs can generate publishing metadata automatically. Choose review mode, or explicitly enable auto-publishing to connected channels. Auto-publish checks export quality and needs your rights confirmation.</p></div><label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={automation.enabled} onChange={(e) => void saveAutomation({ ...automation, enabled: e.target.checked })} className="accent-violet-500" />Automation enabled</label></div>
        <div className="mt-4 grid gap-4 md:grid-cols-[220px_1fr]">
          <label className="text-xs text-zinc-400">Completion action<select value={automation.mode} onChange={(e) => setAutomation((old) => ({ ...old, mode: e.target.value as 'review' | 'auto_publish' }))} className="input mt-1 block w-full"><option value="review">Generate metadata for review</option><option value="auto_publish">Publish automatically</option></select></label>
          <div><p className="text-xs text-zinc-400">Auto-publish destinations <span className="text-zinc-600">(connected accounts only)</span></p><div className="mt-2 flex flex-wrap gap-2">{accounts.filter((account) => account.enabled && account.status === 'connected').map((account) => <label key={account.id} className="flex items-center gap-2 rounded-lg border border-white/[0.07] px-3 py-2 text-xs"><input type="checkbox" checked={automation.account_ids.includes(account.id)} disabled={account.platform === 'tiktok'} onChange={(e) => setAutomation((old) => ({ ...old, account_ids: e.target.checked ? [...old.account_ids, account.id] : old.account_ids.filter((id) => id !== account.id) }))} className="accent-violet-500" />{account.name} · {account.platform === 'tiktok' ? 'TikTok (per-video approval)' : account.platform}</label>)}{!accounts.some((account) => account.enabled && account.status === 'connected') && <p className="text-xs text-zinc-500">Connect and sync a channel below to choose a destination.</p>}</div></div>
        </div>
        {automation.mode === 'auto_publish' && <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.04] p-3 text-xs leading-5 text-amber-100/80"><input type="checkbox" checked={automation.rights_confirmed} onChange={(e) => setAutomation((old) => ({ ...old, rights_confirmed: e.target.checked }))} className="mt-1 accent-violet-500" />I have rights to every source video submitted while auto-publish is enabled. Automated posts publish immediately to the selected channels.</label>}
        <div className="mt-4 flex items-center justify-between gap-3"><p className="text-[11px] text-zinc-500">Changes take effect after saving. Auto-publish requires a configured AI provider, connected Zernio accounts, valid metadata and a passed export quality check.</p><button disabled={busy} onClick={() => void saveAutomation(automation)} className="btn btn-secondary">Save workflow</button></div>
      </section>

      <section className="mb-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Post performance</h2><p className="mt-1 text-xs text-zinc-500">Real metrics returned by the connected platform/provider; unavailable metrics stay blank.</p></div><button disabled={busy || !hasKey} onClick={() => void action(async () => { await api.refreshPublishing(); setAnalytics(await api.publishingAnalytics()) }, 'Post statuses and available metrics refreshed.')} className="btn btn-quiet">Refresh metrics</button></div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">{[['Views', analytics?.totals.views], ['Likes', analytics?.totals.likes], ['Comments', analytics?.totals.comments], ['Shares', analytics?.totals.shares], ['Tracked posts', analytics?.posts_tracked]].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-white/[0.06] bg-black/20 p-3"><p className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</p><p className="mt-1 text-xl font-semibold text-white">{value == null ? '—' : Number(value).toLocaleString()}</p></div>)}</div>
        {!analytics?.posts_tracked && <p className="mt-3 text-xs text-zinc-500">No metrics have been returned for app posts yet. Some platforms expose post status without analytics or require extra account permissions.</p>}
        {!!analytics?.posts_tracked && <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="text-zinc-500"><tr>{['Post', 'Channel', 'Views', 'Likes', 'Comments', 'Shares'].map((label) => <th key={label} className="border-b border-white/[0.07] px-2 py-2 font-medium">{label}</th>)}</tr></thead><tbody>{analytics.snapshots.filter((row) => row.views != null || row.likes != null || row.comments != null || row.shares != null).slice(0, 8).map((row) => <tr key={`${row.publishing_job_id}-${row.fetched_at}`} className="border-b border-white/[0.04]"><td className="max-w-64 truncate px-2 py-2 text-zinc-200">{row.title || 'Untitled'}</td><td className="px-2 py-2 text-zinc-400">{row.account_name} · {row.platform}</td><td className="px-2 py-2">{metric(row.views)}</td><td className="px-2 py-2">{metric(row.likes)}</td><td className="px-2 py-2">{metric(row.comments)}</td><td className="px-2 py-2">{metric(row.shares)}</td></tr>)}</tbody></table></div>}
      </section>

      {automationRuns.length > 0 && <section className="mb-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5"><div><h2 className="text-sm font-bold">Automation activity</h2><p className="mt-1 text-xs text-zinc-500">Per-clip result from the latest completed job.</p></div><div className="mt-3 space-y-2">{automationRuns.slice(0, 12).map((run) => <article key={run.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.06] px-3 py-2 text-xs"><span className="min-w-36 flex-1 truncate text-zinc-200">{run.title || run.clip_id}</span><State status={run.status} /><span className="flex-[2] text-zinc-400">{run.detail}</span><span className="text-zinc-600">{new Date(run.updated_at).toLocaleString()}</span></article>)}</div></section>}

      <section className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-bold">Account connection setup</h2><p className="mt-1 text-xs text-zinc-500">App ko sirf ek Zernio API key chahiye. Har social account ka password/API key yahan mat daalein; account ko platform ke official OAuth page par authorize karein.</p></div>
          <span className={`rounded-full px-3 py-1 text-xs ${hasKey ? 'bg-emerald-400/10 text-emerald-300' : 'bg-zinc-700/40 text-zinc-400'}`}>{hasKey ? 'Key saved' : 'No key'}</span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <input aria-label="Zernio API key" type="password" autoComplete="new-password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder={hasKey ? 'Replace key (leave blank to keep current)' : 'Paste Zernio API key'} className="min-w-64 flex-1 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm" />
          <button disabled={busy || (!keyInput && !hasKey)} onClick={() => void syncAccounts()} className="btn btn-primary">{busy ? 'Working…' : 'Save key & sync accounts'}</button>
          {hasKey && <button disabled={busy} onClick={() => void action(async () => { await api.deleteZernioKey(); setHasKey(false) }, 'Zernio key removed.')} className="btn btn-quiet">Remove key</button>}
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className="text-xs text-zinc-400">Platform<select value={platform} onChange={(e) => setPlatform(e.target.value as SocialPlatform)} className="mt-1 block w-full rounded-lg border border-white/10 bg-[#09090b] px-3 py-2 text-sm text-white">{PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Zernio profile<select value={profileId} onFocus={() => { if (hasKey && !profiles.length) void api.zernioProfiles().then(setProfiles).catch((e) => setError(e.message)) }} onChange={(e) => setProfileId(e.target.value)} className="mt-1 block w-full rounded-lg border border-white/10 bg-[#09090b] px-3 py-2 text-sm text-white"><option value="">Choose profile</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <button disabled={!hasKey || !profileId || busy} onClick={() => void connectAccount()} className="btn btn-secondary self-end">+ Connect another {PLATFORMS.find((p) => p.id === platform)?.label} account</button>
        </div>
        <p className="mt-3 rounded-lg border border-white/[0.06] bg-black/20 p-3 text-xs leading-5 text-zinc-400">{PLATFORM_SETUP[platform]} Connect button ko har extra account ke liye dobara use karein, OAuth mein alag login/account choose karein, phir “Save key & sync accounts” dabayein. Account ID ya platform password manually dena zaroori nahi.</p>
        <details className="mt-4 text-xs text-zinc-500"><summary className="cursor-pointer">Add an existing Zernio account ID manually</summary>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <input aria-label="Account display name" placeholder="Account name" value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} className="input" />
            <input aria-label="Platform username" placeholder="Username / channel" value={manual.username} onChange={(e) => setManual({ ...manual, username: e.target.value })} className="input" />
            <input aria-label="Zernio account ID" placeholder="Zernio account ID" value={manual.zernio_account_id} onChange={(e) => setManual({ ...manual, zernio_account_id: e.target.value })} className="input" />
            <input aria-label="Zernio profile ID" placeholder="Zernio profile ID" value={manual.zernio_profile_id} onChange={(e) => setManual({ ...manual, zernio_profile_id: e.target.value })} className="input" />
          </div>
          <button disabled={busy || !manual.name || !manual.zernio_account_id} onClick={() => void addManualAccount()} className="btn btn-secondary mt-3">Save unverified account</button>
        </details>
      </section>

      <section className="mt-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Your channels & accounts</h2><p className="mt-1 text-xs text-zinc-500">Multiple accounts per platform are supported. Expand an account to see videos uploaded or queued from this app.</p></div><input aria-label="Search accounts" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter accounts" className="input max-w-64" /></div>
        <div className="mt-4 flex flex-wrap gap-2">{PLATFORMS.map((item) => <button key={item.id} onClick={() => { setPlatform(item.id); setProfileId('') }} className={`rounded-full border px-3 py-1.5 text-xs ${platform === item.id ? 'border-violet-400/50 bg-violet-400/10 text-violet-200' : 'border-white/10 text-zinc-400'}`}>{item.label} <span className="ml-1 text-zinc-500">{platformCounts[item.id]}</span></button>)}</div>
        <div className="mt-4 divide-y divide-white/[0.06]">
          {visibleAccounts.map((account) => <AccountRow key={account.id} account={account} busy={busy} onToggle={() => void action(async () => { await api.patchSocialAccount(account.id, { enabled: !account.enabled }) })} onRemove={() => { if (window.confirm(`Remove ${account.name}?`)) void action(() => api.removeSocialAccount(account.id), 'Account removed or disabled.') }} />)}
          {!visibleAccounts.length && <p className="py-6 text-sm text-zinc-500">No verified accounts yet. Connect with OAuth, then sync.</p>}
        </div>
      </section>

      <section className="mt-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Review an export</h2><p className="mt-1 text-xs text-zinc-500">Metadata is generated only from the source title, channel and clip transcript/context.</p></div><select aria-label="Select exported clip" value={selectedExport} onChange={(e) => setSelectedExport(e.target.value)} className="input min-w-64"><option value="">Choose an exported clip</option>{exports.map(({ clip, export: exp, job }) => <option key={exp.id} value={exp.id}>{job.source?.title || 'Video'} · {clip.title} · {exp.ratio}</option>)}</select></div>
        {activeExport && <>
          <video controls preload="metadata" src={activeExport.export.download_url} className="mb-4 max-h-72 w-full rounded-xl bg-black" />
          {exportQuality && <div className={`mb-4 rounded-xl border p-3 text-xs ${exportQuality.status === 'passed' ? 'border-emerald-400/20 bg-emerald-400/[0.04]' : 'border-amber-400/20 bg-amber-400/[0.04]'}`}><p className="font-semibold">Export quality: {exportQuality.status}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-zinc-400">{exportQuality.checks.map((check) => <span key={check.name} title={check.detail}>{check.passed ? '✓' : '!' } {check.name.replaceAll('_', ' ')}</span>)}</div></div>}
          <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={() => void generateMetadata()} className="btn btn-secondary">Generate metadata</button><button disabled={busy || !metadata.title} onClick={() => void action(() => saveMetadata(approved), 'Metadata saved.')} className="btn btn-quiet">Save edits</button></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <Field label="Title"><input maxLength={100} value={metadata.title} onChange={(e) => update('title', e.target.value)} className="input" /></Field>
            <Field label="Hook"><input value={metadata.hook} onChange={(e) => update('hook', e.target.value)} className="input" /></Field>
            <Field label="YouTube description"><textarea value={metadata.youtube_description} onChange={(e) => update('youtube_description', e.target.value)} className="textarea min-h-28" /></Field>
            <Field label="Hashtags (comma separated)"><textarea value={metadata.hashtags.join(', ')} onChange={(e) => update('hashtags', e.target.value.split(',').map((v) => v.trim().replace(/^#/, '')).filter(Boolean).slice(0, 20))} className="textarea min-h-28" /></Field>
            {PLATFORMS.map((p) => <Field key={p.id} label={`${p.label} caption`}><textarea value={metadata.captions[p.id] ?? ''} onChange={(e) => update('captions', { ...metadata.captions, [p.id]: e.target.value })} className="textarea min-h-20" /></Field>)}
            <Field label="YouTube privacy"><select value={String(metadata.privacy.youtube ?? 'unlisted')} onChange={(e) => update('privacy', { ...metadata.privacy, youtube: e.target.value })} className="input"><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></Field>
            {tiktokSelected && <>
              <Field label="TikTok privacy"><select value={String(metadata.privacy.tiktok_privacy_level ?? '')} onChange={(e) => update('privacy', { ...metadata.privacy, tiktok_privacy_level: e.target.value })} className="input"><option value="">Choose TikTok account privacy</option><option value="PUBLIC_TO_EVERYONE">Everyone</option><option value="MUTUAL_FOLLOW_FRIENDS">Friends</option><option value="SELF_ONLY">Only me</option></select></Field>
              <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={metadata.privacy.tiktok_content_preview_confirmed === true} onChange={(e) => update('privacy', { ...metadata.privacy, tiktok_content_preview_confirmed: e.target.checked })} className="accent-violet-500" />I previewed and confirm the TikTok video content.</label>
              <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={metadata.privacy.tiktok_express_consent_given === true} onChange={(e) => update('privacy', { ...metadata.privacy, tiktok_express_consent_given: e.target.checked })} className="accent-violet-500" />I give TikTok express consent to publish this video.</label>
            </>}
            <p className="self-end text-xs text-zinc-500">Category: {metadata.category || '—'} · Thumbnail words: {metadata.thumbnail_keywords.join(', ') || '—'} · Suggested time: {metadata.posting_time_category || '—'}</p>
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={approved} onChange={(e) => { setApproved(e.target.checked); update('approved', e.target.checked) }} className="mt-0.5 accent-violet-500" />I reviewed this video and all metadata, confirm I have the rights to publish it, and approve the selected accounts.</label>
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Choose channel(s) to upload</p><p className="mt-1 text-xs text-zinc-500">Select one channel or several. Same clip title/description will be adapted to each selected platform.</p></div><select aria-label="Filter channels by platform" value={accountPlatform} onChange={(e) => { const next = e.target.value as SocialPlatform; setAccountPlatform(next); const first = accounts.find((a) => a.platform === next && a.enabled && a.status === 'connected'); setSelectedAccounts(first ? [first.id] : []) }} className="input">{PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label} · {platformCounts[p.id]} accounts</option>)}</select></div>
            <div className="mb-2 flex gap-2"><button onClick={() => setSelectedAccounts(accounts.filter((a) => a.platform === accountPlatform && a.enabled && a.status === 'connected').map((a) => a.id))} className="btn btn-quiet">Select all connected {PLATFORMS.find((p) => p.id === accountPlatform)?.label}</button><button onClick={() => setSelectedAccounts([])} className="btn btn-quiet">Clear selection</button></div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{accounts.filter((a) => a.platform === accountPlatform && a.enabled).map((account) => <label key={account.id} className="flex items-center gap-2 rounded-lg border border-white/[0.06] p-3 text-sm"><input type="checkbox" checked={selectedAccounts.includes(account.id)} disabled={account.status !== 'connected'} onChange={(e) => setSelectedAccounts((old) => e.target.checked ? [...old, account.id] : old.filter((id) => id !== account.id))} className="accent-violet-500" /><span className="min-w-0 flex-1 truncate">{account.name}<small className="ml-2 text-zinc-500">{account.username && `@${account.username}`}</small></span><State status={account.status} /></label>)}</div>
            <div className="mt-4 flex flex-wrap items-end gap-4">
              <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="radio" checked={publishNow} onChange={() => setPublishNow(true)} />Publish now</label>
              <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="radio" checked={!publishNow} onChange={() => setPublishNow(false)} />Schedule</label>
              {!publishNow && <label className="text-xs text-zinc-400">Local time<input type="datetime-local" value={schedule} onChange={(e) => setSchedule(e.target.value)} className="input mt-1 block" /></label>}
              <label className="ml-auto flex items-center gap-2 text-xs text-amber-200"><input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />Dry run (sends nothing)</label>
              <button disabled={busy || !selectedAccounts.length || !approved || (!publishNow && !schedule)} onClick={() => void queuePosts()} className="btn btn-primary">{dryRun ? 'Preview queue' : 'Queue approved posts'}</button>
            </div>
          </div>
        </>}
      </section>

      <section className="mt-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
        <div className="flex items-center justify-between"><div><h2 className="text-sm font-bold">Per-account post history</h2><p className="mt-1 text-xs text-zinc-500">Scheduled and in-progress posts refresh automatically while Zernio is configured.</p></div><button disabled={busy} onClick={() => void action(async () => { setQueue(await api.refreshPublishing()) })} className="btn btn-quiet">Refresh</button></div>
        <div className="mt-4 space-y-2">{queue.map((item) => <article key={item.id} className="grid gap-2 rounded-xl border border-white/[0.06] p-3 md:grid-cols-[1fr_auto_auto] md:items-center"><div className="min-w-0"><p className="truncate text-sm font-medium">{item.title || 'Untitled'} <span className="text-zinc-500">→ {item.account_name} ({item.platform})</span></p><p className="mt-1 text-xs text-zinc-500">{item.schedule_time ? `Scheduled ${new Date(item.schedule_time).toLocaleString()}` : new Date(item.created_at).toLocaleString()} {item.provider_post_id ? `· Post ${item.provider_post_id}` : ''}</p>{item.error && <p className="mt-1 text-xs text-red-300">{item.error}</p>}</div><State status={item.status} /><div className="flex gap-2">{item.dry_run && <span className="text-xs text-amber-300">Dry run</span>}{item.status === 'failed' && !item.dry_run && <button onClick={() => void action(async () => { await api.retryPublishing(item.id) }, 'Retry submitted.')} className="btn btn-quiet">Retry</button>}</div></article>)}{!queue.length && <p className="py-5 text-sm text-zinc-500">No publishing history yet.</p>}</div>
      </section>
    </div>
  )
}

function AccountRow({ account, busy, onToggle, onRemove }: { account: SocialAccount; busy: boolean; onToggle: () => void; onRemove: () => void }) {
  const [expanded, setExpanded] = useState(false)
  const [history, setHistory] = useState<PublishingJob[]>([])
  const [platformPosts, setPlatformPosts] = useState<AccountPost[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState('')
  async function toggleHistory() {
    if (!expanded && !history.length) {
      setLoadingHistory(true); setHistoryError('')
      try {
        const [local, remote] = await Promise.all([api.publishingJobs(account.id), api.syncAccountPosts(account.id)])
        setHistory(local); setPlatformPosts(remote)
      }
      catch (e) { setHistoryError(e instanceof Error ? e.message : 'Could not load channel history.') }
      finally { setLoadingHistory(false) }
    }
    setExpanded((old) => !old)
  }
  return <div className="border-b border-white/[0.06] py-3 last:border-0"><div className="flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{account.name}<span className="ml-2 text-xs text-zinc-500">{account.username && `@${account.username}`} · {account.platform}</span></p><p className="mt-1 truncate font-mono text-[10px] text-zinc-600">{account.zernio_account_id} · profile {account.zernio_profile_id || '—'}</p></div><State status={account.status} /><label className="flex items-center gap-2 text-xs text-zinc-400">Enabled<input aria-label={`Enable ${account.name}`} type="checkbox" checked={account.enabled} disabled={busy || account.status === 'removed'} onChange={onToggle} className="accent-violet-500" /></label><button disabled={busy} onClick={onRemove} className="btn btn-quiet">Remove</button><button onClick={() => void toggleHistory()} className="btn btn-quiet">{expanded ? 'Hide videos' : 'Channel videos'}</button></div>{expanded && <div className="mt-3 space-y-4 rounded-lg bg-black/20 p-3">{loadingHistory ? <p className="text-xs text-zinc-400">Loading channel history…</p> : historyError ? <p className="text-xs text-red-300">{historyError}</p> : <><div><p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Recent videos on this platform</p>{platformPosts.length ? <div className="space-y-2">{platformPosts.map((post) => <div key={post.platformPostId || post.platformPostUrl || `${post.publishedAt}-${post.content}`} className="flex flex-wrap items-center gap-2 text-xs">{post.thumbnailUrl && <img src={post.thumbnailUrl} alt="" className="h-9 w-14 rounded object-cover" />}<span className="min-w-0 flex-1 truncate text-zinc-200">{post.content || post.mediaType || 'Video post'}</span><span className="text-zinc-500">{post.publishedAt ? new Date(post.publishedAt).toLocaleString() : ''}</span>{post.platformPostUrl && <a href={post.platformPostUrl} target="_blank" rel="noreferrer" className="text-violet-300 hover:text-violet-200">Open</a>}</div>)}</div> : <p className="text-xs text-zinc-500">Platform ne recent post list nahi di.</p>}</div><div><p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Uploads from this app</p>{history.length ? <div className="space-y-2">{history.map((post) => <div key={post.id} className="flex flex-wrap items-center gap-2 text-xs"><span className="min-w-0 flex-1 truncate text-zinc-200">{post.title || 'Untitled video'}</span><State status={post.dry_run ? 'dry_run' : post.status} /><span className="text-zinc-500">{post.published_at ? new Date(post.published_at).toLocaleString() : new Date(post.created_at).toLocaleString()}</span></div>)}</div> : <p className="text-xs text-zinc-500">Is app se abhi tak koi video upload ya queue nahi hua.</p>}</div></>}</div>}</div>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block text-xs text-zinc-400">{label}<div className="mt-1">{children}</div></label> }
function metric(value: number | null) { return value == null ? '—' : value.toLocaleString() }
function State({ status }: { status: string }) { return <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold ${status === 'connected' || status === 'published' ? 'bg-emerald-400/10 text-emerald-300' : status === 'failed' || status === 'disconnected' ? 'bg-red-400/10 text-red-300' : 'bg-zinc-700/40 text-zinc-400'}`}>{status.replaceAll('_', ' ')}</span> }
