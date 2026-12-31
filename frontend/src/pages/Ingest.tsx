import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import {
  ApiError,
  api,
  formatDuration,
  type Job,
  type JobSettingsOverrides,
  type IngestProgress,
  type ProviderStatus,
  type VideoPreset,
  type CaptionStyle,
} from '../api'
import { ErrorNote } from '../components/ErrorNote'

const CAPTION_POSITIONS: { key: NonNullable<JobSettingsOverrides['caption_position']>; glyph: string; label: string }[] = [
  { key: 'top_left', glyph: '↖', label: 'Top left' }, { key: 'top_center', glyph: '↑', label: 'Top center' }, { key: 'top_right', glyph: '↗', label: 'Top right' },
  { key: 'center_left', glyph: '←', label: 'Center left' }, { key: 'center', glyph: '•', label: 'Center' }, { key: 'center_right', glyph: '→', label: 'Center right' },
  { key: 'bottom_left', glyph: '↙', label: 'Bottom left' }, { key: 'bottom_center', glyph: '↓', label: 'Bottom center' }, { key: 'bottom_right', glyph: '↘', label: 'Bottom right' },
]
const positionCoordinates: Record<string, [number, number]> = {
  top_left: [10, 12], top_center: [50, 12], top_right: [90, 12],
  center_left: [10, 50], center: [50, 50], center_right: [90, 50],
  bottom_left: [10, 88], bottom_center: [50, 88], bottom_right: [90, 88],
}

function parseTimeInput(value: string): number | null {
  const parts = value.trim().split(':')
  if (parts.length > 3 || parts.some((part) => part.trim() === '')) return null
  const values = parts.map(Number)
  if (values.some((part) => !Number.isFinite(part) || part < 0)) return null
  if (parts.length > 1 && values[values.length - 1] >= 60) return null
  if (parts.length === 3 && values[1] >= 60) return null
  if (parts.length === 1) return values[0]
  if (parts.length === 2) return values[0] * 60 + values[1]
  return values[0] * 3600 + values[1] * 60 + values[2]
}

export function Ingest() {
  const navigate = useNavigate()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<'url' | 'file' | 'batch' | null>(null)
  const [batchLinks, setBatchLinks] = useState('')
  const [batchResults, setBatchResults] = useState<{ url: string; status: 'queued' | 'failed'; jobId?: string; error?: string }[]>([])
  const [error, setError] = useState<ApiError | Error | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [activeProvider, setActiveProvider] = useState('openai')
  const [presets, setPresets] = useState<VideoPreset[]>([])
  const [captionStyles, setCaptionStyles] = useState<CaptionStyle[]>([])
  const [presetName, setPresetName] = useState('')
  const [selectedPreset, setSelectedPreset] = useState('')
  const [showPresetSave, setShowPresetSave] = useState(false)
  const [musicSourceId, setMusicSourceId] = useState('')
  const [musicBusy, setMusicBusy] = useState(false)
  const [overrides, setOverrides] = useState<JobSettingsOverrides>({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [mode, setMode] = useState<'auto' | 'manual' | 'live'>('auto')
  const [manualStart, setManualStart] = useState('00:00')
  const [manualEnd, setManualEnd] = useState('01:00')
  const [rightsConfirmed, setRightsConfirmed] = useState(false)
  const [quality, setQuality] = useState<'full-hd' | '4k'>('full-hd')
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.listJobs(8).then(setJobs).catch(() => undefined)
    api.providerStatus().then(setProviders).catch(() => undefined)
    api.getSettings().then((settings) => setActiveProvider(settings.active_provider)).catch(() => undefined)
    api.listPresets().then(setPresets).catch(() => undefined)
    api.captionStyles().then(setCaptionStyles).catch(() => undefined)
  }, [])

  const ensureMusicSource = useCallback(async () => {
    if (!overrides.music_enabled) return undefined
    if (overrides.background_music_source_id) return overrides.background_music_source_id
    if (musicSourceId) return musicSourceId
    throw new Error('Choose an audio file you have permission to publish as background music.')
  }, [musicSourceId, overrides.background_music_source_id, overrides.music_enabled])

  const uploadMusic = async (file?: File) => {
    if (!file) return
    setMusicBusy(true)
    setError(null)
    try {
      const source = await api.uploadSource(file)
      if (!source.has_audio) throw new Error('This file has no readable audio track. Choose an MP3, WAV, M4A, AAC, FLAC or other supported audio file.')
      setMusicSourceId(source.id)
      setOverrides((current) => ({ ...current, music_enabled: true, background_music_source_id: source.id, music_auto_pick: true }))
    } catch (err) {
      setError(err as Error)
    } finally {
      setMusicBusy(false)
    }
  }

  const start = useCallback(
    async (
      kind: 'url' | 'file',
      run: () => Promise<{ id: string }>,
      manualRange?: { start: number; end: number },
    ) => {
      setBusy(kind)
      setError(null)
      try {
        const source = await run()
        const trackId = await ensureMusicSource()
        const job = await api.createJob(source.id, {
          ...overrides,
          background_music_source_id: trackId,
        })
        const query = new URLSearchParams()
        if (manualRange) {
          query.set('manual_edit', '1')
          query.set('start_s', String(manualRange.start))
          query.set('end_s', String(manualRange.end))
        }
        navigate(`/jobs/${job.id}${query.size ? `?${query}` : ''}`)
      } catch (err) {
        setError(err as Error)
      } finally {
        setBusy(null)
      }
    },
    [ensureMusicSource, navigate, overrides],
  )

  const startUrl = (manualEdit: boolean) => {
    if (!url.trim() || busy) return
    let manualRange: { start: number; end: number } | undefined
    if (manualEdit || mode === 'manual') {
      const start = parseTimeInput(manualStart)
      const end = parseTimeInput(manualEnd)
      if (start === null || end === null || end <= start) {
        setError(new Error('Manual edit ke liye valid start/end time daalein (MM:SS), aur end start ke baad ho.'))
        return
      }
      manualRange = { start, end }
    }
    const ingestId = `ingest-${crypto.randomUUID()}`
    setIngestProgress({
      stage: 'Resolving YouTube URL',
      percent: 0,
      downloaded: 0,
      total: 0,
      error: null,
    })

    let polling = true
    const poll = window.setInterval(() => {
      if (!polling) return
      void api.getIngestProgress(ingestId)
        .then(setIngestProgress)
        .catch(() => undefined)
    }, 500)

    void start('url', async () => {
      try {
        return await api.ingestYouTube(url.trim(), undefined, ingestId)
      } finally {
        polling = false
        window.clearInterval(poll)
      }
    }, manualRange).finally(() => setIngestProgress(null))
  }

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault()
    startUrl(mode === 'manual')
  }

  const submitManualEdit = () => startUrl(true)

  const submitFile = (file: File) => void start('file', () => api.uploadSource(file))

  const submitBatch = async () => {
    const links = batchLinks.split(/[\r\n]+/).map((link) => link.trim()).filter(Boolean)
    if (!links.length || busy) return
    if (links.length > 12) {
      setError(new Error('Ek batch mein maximum 12 YouTube links add kar sakte hain.'))
      return
    }
    setError(null)
    setBusy('batch')
    setBatchLinks('')
    setBatchResults(links.map((link) => ({ url: link, status: 'queued' })))
    let trackId: string | undefined
    try {
      trackId = await ensureMusicSource()
    } catch (err) {
      setError(err as Error)
      setBusy(null)
      setIngestProgress(null)
      return
    }
    for (let index = 0; index < links.length; index += 1) {
      const link = links[index]
      const ingestId = `ingest-${crypto.randomUUID()}`
      setIngestProgress({ stage: `Queue ${index + 1}/${links.length}: resolving video`, percent: 0, downloaded: 0, total: 0, error: null })
      const poll = window.setInterval(() => {
        void api.getIngestProgress(ingestId).then(setIngestProgress).catch(() => undefined)
      }, 500)
      try {
        const source = await api.ingestYouTube(link, undefined, ingestId)
        window.clearInterval(poll)
        const job = await api.createJob(source.id, {
          ...overrides,
          background_music_source_id: trackId,
        })
        setBatchResults((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, status: 'queued', jobId: job.id } : item))
        setJobs((items) => [job, ...items].slice(0, 8))
      } catch (err) {
        window.clearInterval(poll)
        const message = err instanceof Error ? err.message : 'Video import failed.'
        setBatchResults((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, status: 'failed', error: message } : item))
      }
      setIngestProgress(null)
    }
    setBusy(null)
  }

  const usableProvider = providers.find((p) => p.name === activeProvider && p.available)

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">StomstunnerStudio</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[42px]">
          Turn any video into viral clips
        </h1>
        <p className="mt-2 text-sm text-zinc-500">
          Paste a link or upload your video. AI handles highlights, captions and reframing.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <section className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5 md:p-6">
          <div className="mb-5 flex rounded-xl border border-white/[0.07] bg-black/20 p-1">
            <button
              type="button"
              onClick={() => setMode('auto')}
              className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                mode === 'auto' ? 'bg-violet-600 text-white' : 'text-zinc-500 hover:text-white'
              }`}
            >
              Auto highlights
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                mode === 'live' ? 'bg-violet-600 text-white' : 'text-zinc-500 hover:text-white'
              }`}
            >
              Live stream
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                mode === 'manual' ? 'bg-violet-600 text-white' : 'text-zinc-500 hover:text-white'
              }`}
            >
              Manual edit
            </button>
          </div>

          <form onSubmit={submitUrl}>
            <label htmlFor="url" className="mb-2 block text-xs font-semibold text-zinc-400">
              YouTube link
            </label>
            <div className="flex gap-2 rounded-xl border border-white/[0.08] bg-black/20 p-2 focus-within:border-violet-500">
              <input
                id="url"
                className="min-w-0 flex-1 bg-transparent px-3 text-sm text-white outline-none placeholder:text-zinc-600"
                placeholder="https://youtube.com/watch?v=..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                disabled={busy !== null}
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-violet-600 px-5 py-3 text-sm font-bold text-white shadow-[0_8px_24px_rgba(124,58,237,.25)] hover:bg-violet-500 disabled:opacity-40"
                disabled={busy !== null || !url.trim() || (mode === 'live' && !rightsConfirmed)}
              >
                {busy === 'url' ? 'Fetching...' : mode === 'manual' ? 'Download & edit' : 'Generate AI clips'}
              </button>
              <button
                type="button"
                onClick={submitManualEdit}
                className="shrink-0 rounded-lg border border-violet-400/30 px-4 py-3 text-sm font-semibold text-violet-200 hover:bg-violet-500/10 disabled:opacity-40"
                disabled={busy !== null || !url.trim() || mode === 'live'}
              >
                Manual edit
              </button>
            </div>
          </form>

          <div className="mt-3 rounded-lg border border-violet-400/15 bg-violet-500/[0.04] p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-violet-200">
              <input type="checkbox" checked={overrides.music_enabled ?? false} onChange={(event) => setOverrides((current) => ({ ...current, music_enabled: event.target.checked }))} className="accent-violet-500" />
              Optional background music for this video
            </label>
            {overrides.music_enabled && <div className="mt-3 rounded-lg border border-white/[0.07] bg-black/20 p-3">
              <label className="block text-xs font-medium text-zinc-300">Choose an authorized audio file
                <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg" disabled={musicBusy} onChange={(event) => { void uploadMusic(event.target.files?.[0]); event.currentTarget.value = '' }} className="mt-2 block w-full text-xs text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-violet-500/15 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-violet-200" />
              </label>
              {musicBusy && <p className="mt-2 text-[11px] text-violet-200">Importing and checking audio…</p>}
              {musicSourceId && <div className="mt-3"><audio controls preload="none" src={api.sourceMediaUrl(musicSourceId)} className="h-9 w-full" /><button type="button" onClick={() => { setMusicSourceId(''); setOverrides((current) => ({ ...current, background_music_source_id: undefined })) }} className="mt-2 text-[11px] text-zinc-500 hover:text-white">Remove selected track</button></div>}
              {!musicSourceId && <p className="mt-2 text-[11px] leading-5 text-amber-200/80">Upload the track file itself. The app cannot take music from a YouTube link; use audio you own or are licensed to publish.</p>}
            </div>}
            <p className="mt-2 text-[11px] text-zinc-500">Auto-pick finds a strong section that fits each clip, then mixes it under the original audio for export.</p>
          </div>

          <div className="mt-5 rounded-xl border border-violet-400/15 bg-violet-400/[0.035] p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-zinc-200">Batch video queue</h2>
                <p className="mt-1 text-xs text-zinc-500">Har line mein ek YouTube link · maximum 12. Import ke baad clipping queue mein chalti rahegi.</p>
              </div>
              <span className="shrink-0 rounded-full border border-white/[0.08] px-2.5 py-1 text-[11px] text-zinc-500">{batchLinks.split(/[\r\n]+/).filter((link) => link.trim()).length}/12</span>
            </div>
            <textarea
              aria-label="YouTube video links, one per line"
              value={batchLinks}
              onChange={(event) => setBatchLinks(event.target.value)}
              disabled={busy !== null}
              rows={4}
              placeholder={'https://youtu.be/...\nhttps://youtube.com/watch?v=...'}
              className="w-full resize-y rounded-lg border border-white/[0.08] bg-black/25 px-3 py-3 text-sm text-white outline-none placeholder:text-zinc-700 focus:border-violet-500/60 disabled:opacity-50"
              spellCheck={false}
            />
            <button
              type="button"
              onClick={() => void submitBatch()}
              disabled={busy !== null || !batchLinks.trim() || batchLinks.split(/[\r\n]+/).filter((link) => link.trim()).length > 12}
              className="mt-3 w-full rounded-lg border border-violet-400/25 bg-violet-500/10 px-4 py-2.5 text-sm font-semibold text-violet-200 hover:bg-violet-500/20 disabled:opacity-40"
            >
              {busy === 'batch' ? 'Importing queue…' : 'Add links to queue'}
            </button>
            {batchResults.length > 0 && (
              <ol className="mt-3 max-h-44 space-y-1.5 overflow-y-auto">
                {batchResults.map((item, index) => (
                  <li key={`${index}-${item.url}`} className="flex min-w-0 items-center gap-2 rounded-md bg-black/20 px-2.5 py-2 text-xs">
                    <span className={item.status === 'failed' ? 'text-rose-400' : item.jobId ? 'text-emerald-400' : 'text-violet-300'}>{item.status === 'failed' ? 'Failed' : item.jobId ? 'Queued' : 'Waiting'}</span>
                    <span className="min-w-0 flex-1 truncate text-zinc-400" title={item.error || item.url}>{item.error || item.url}</span>
                    {item.jobId && <button type="button" onClick={() => navigate(`/jobs/${item.jobId}`)} className="text-violet-300 hover:text-white">Open</button>}
                  </li>
                ))}
              </ol>
            )}
          </div>

          {mode === 'manual' && (
            <div className="mt-5 grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-zinc-500">
                Start time
                <input
                  value={manualStart}
                  onChange={(event) => setManualStart(event.target.value)}
                  className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-sm text-white"
                  placeholder="00:00"
                />
              </label>
              <label className="text-xs font-semibold text-zinc-500">
                End time
                <input
                  value={manualEnd}
                  onChange={(event) => setManualEnd(event.target.value)}
                  className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-sm text-white"
                  placeholder="01:00"
                />
              </label>
            </div>
          )}

          {mode === 'live' && (
            <div className="mt-5 space-y-3 rounded-xl border border-white/[0.07] bg-black/10 p-4">
              <label className="flex items-start gap-3 text-xs leading-relaxed text-zinc-400">
                <input
                  type="checkbox"
                  checked={rightsConfirmed}
                  onChange={(event) => setRightsConfirmed(event.target.checked)}
                  className="mt-0.5 size-4 accent-violet-500"
                />
                I inspected this stream and confirm I have rights or permission to capture and publish it.
              </label>
              <p className="text-[11px] leading-relaxed text-amber-300/80">
                Live capture stays paused until rights are confirmed. No platform posting happens automatically.
              </p>
            </div>
          )}

          <div className="my-5 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-widest text-zinc-600">
            <span className="h-px flex-1 bg-white/[0.07]" />
            or
            <span className="h-px flex-1 bg-white/[0.07]" />
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault()
              if (busy) return
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              if (busy) return
              const file = event.dataTransfer.files[0]
              if (file) submitFile(file)
            }}
            role="group"
            aria-label="Upload a video from this computer"
            className={`flex min-h-32 cursor-pointer items-center justify-center rounded-xl border border-dashed px-5 text-center transition ${
              dragging
                ? 'border-violet-500 bg-violet-500/[0.08]'
                : 'border-white/[0.09] bg-white/[0.02] hover:border-violet-500/70'
            }`}
          >
            <div>
              <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-violet-500/10 text-violet-400">↑</div>
              <p className="text-sm font-semibold text-zinc-300">
                {busy === 'file' ? 'Uploading video...' : 'Drop a video here'}
              </p>
              <p className="mt-1 text-xs text-zinc-500">or choose a video from your computer</p>
              <label
                htmlFor="local-video-file"
                className={`mt-3 inline-flex cursor-pointer items-center rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 ${busy ? 'pointer-events-none opacity-50' : ''}`}
              >
                Choose local video
              </label>
              <p className="mt-2 text-[11px] text-zinc-600">MP4, MOV, MKV, WEBM or MP3</p>
            </div>
          </div>
          <input
            id="local-video-file"
            ref={fileInput}
            type="file"
            className="hidden"
            accept="video/*,audio/*"
            disabled={busy !== null}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) submitFile(file)
              event.target.value = ''
            }}
          />
        </section>

        <aside className="rounded-2xl border border-white/[0.07] bg-[#111114] p-5">
          <details className="option-group rounded-lg border border-violet-400/20 bg-violet-500/[0.04] p-3">
          <summary className="cursor-pointer list-none text-sm font-semibold text-violet-200">Presets · {presets.length} saved</summary>
          <p className="mt-2 text-xs text-zinc-500">Choose a saved look and use it for the next video link.</p>
          <div className="mt-3 flex gap-2">
            <select aria-label="Choose a video preset" value={selectedPreset} onChange={(event) => {
              const preset = presets.find((item) => item.id === event.target.value)
              setSelectedPreset(event.target.value)
              if (preset) {
                setOverrides((current) => ({ ...current, ...preset.settings }))
                if (preset.settings.quality) setQuality(preset.settings.quality)
              }
            }} className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-zinc-200">
              <option value="">Choose a preset…</option>
              {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
            </select>
            {selectedPreset && <button type="button" title="Delete selected preset" onClick={() => {
              const preset = presets.find((item) => item.id === selectedPreset)
              if (!preset) return
              void api.deletePreset(preset.id).then(() => {
                setPresets((items) => items.filter((item) => item.id !== preset.id))
                setSelectedPreset('')
              }).catch((err) => setError(err as Error))
            }} className="rounded-lg border border-white/[0.08] px-3 text-sm text-zinc-400 hover:text-rose-300">Delete</button>}
          </div>
          {!showPresetSave ? <button type="button" onClick={() => setShowPresetSave(true)} className="mt-3 w-full rounded-lg border border-violet-400/20 px-3 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-500/10">Save current options as a preset</button> : <div className="mt-3 rounded-md border border-white/[0.08] p-3"><p className="text-sm text-zinc-200">Save all these options as a reusable preset?</p><input value={presetName} onChange={(event) => setPresetName(event.target.value)} maxLength={48} placeholder="Preset name" aria-label="Preset name" className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-white placeholder:text-zinc-600" /><div className="mt-2 flex gap-2"><button type="button" disabled={!presetName.trim()} onClick={() => void api.createPreset(presetName.trim(), overrides).then((preset) => { setPresets((items) => [...items.filter((item) => item.id !== preset.id), preset]); setSelectedPreset(preset.id); setPresetName(''); setShowPresetSave(false) }).catch((err) => setError(err as Error))} className="flex-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Yes, save preset</button><button type="button" onClick={() => { setShowPresetSave(false); setPresetName('') }} className="rounded-lg border border-white/[0.08] px-3 py-2 text-xs text-zinc-400">Not now</button></div></div>}
          </details>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">Output</p>
          <label className="mt-5 block text-xs font-semibold text-zinc-400">Format</label>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {(['9:16', '1:1', '16:9'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setOverrides((current) => ({ ...current, ratio }))}
                className={`rounded-lg border py-3 text-xs font-bold ${
                  (overrides.ratio ?? '9:16') === ratio
                    ? 'border-violet-500 bg-violet-500/10 text-violet-300'
                    : 'border-white/[0.08] text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>

          <label className="mt-6 block text-xs font-semibold text-zinc-400">Quality</label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setQuality('full-hd')
                setOverrides((current) => ({ ...current, quality: 'full-hd' }))
              }}
              className={`rounded-lg border py-3 text-xs font-bold ${
                quality === 'full-hd'
                  ? 'border-violet-500 bg-violet-500/10 text-violet-300'
                  : 'border-white/[0.08] text-zinc-500'
              }`}
            >
              Full HD
            </button>
            <button
              type="button"
              onClick={() => {
                setQuality('4k')
                setOverrides((current) => ({ ...current, quality: '4k' }))
              }}
              className={`rounded-lg border py-3 text-xs font-bold ${
                quality === '4k'
                  ? 'border-violet-500 bg-violet-500/10 text-violet-300'
                  : 'border-white/[0.08] text-zinc-500'
              }`}
            >
              4K
            </button>
          </div>

          <details className="option-group mt-5 rounded-lg border border-white/[0.08] p-3">
          <summary className="cursor-pointer list-none text-sm font-semibold text-zinc-300">Framing · {({crop:'Crop to fill',fit:'Fit on pure black',blur_background:'Blurred background',solid_background:'Solid background',gameplay:'Gaming · facecam + gameplay',podcast_split:'Podcast · speaker split'} as Record<string,string>)[overrides.frame_mode ?? 'crop']}</summary>
          <label className="mt-3 block text-xs font-semibold text-zinc-400">Video framing</label>
          <select value={overrides.frame_mode ?? 'crop'} onChange={(event) => setOverrides((current) => ({ ...current, frame_mode: event.target.value as JobSettingsOverrides['frame_mode'] }))} className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-sm text-zinc-200">
            <option value="crop">Crop to fill</option><option value="fit">Fit on pure black</option><option value="blur_background">Blurred background</option><option value="solid_background">Solid color background</option><option value="gameplay">Gaming · facecam + gameplay</option><option value="podcast_split">Podcast · speaker split</option>
          </select>
          {overrides.frame_mode === 'podcast_split' && <p className="mt-2 text-xs text-zinc-400">Portrait output stacks two tracked speakers; landscape output places them side by side.</p>}
          {(overrides.frame_mode === 'fit' || overrides.frame_mode === 'blur_background' || overrides.frame_mode === 'solid_background') && <label className="mt-4 block text-xs text-zinc-400">Video size · {overrides.frame_scale ?? 85}%<input type="range" min="50" max="400" step="5" value={overrides.frame_scale ?? 85} onChange={(event) => setOverrides((current) => ({ ...current, frame_scale: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" /></label>}
          {overrides.frame_mode === 'solid_background' && <label className="mt-3 block text-xs text-zinc-400">Background color<input type="color" value={overrides.frame_background ?? '#000000'} onChange={(event) => setOverrides((current) => ({ ...current, frame_background: event.target.value }))} className="mt-2 h-9 w-full rounded bg-transparent" /></label>}
          </details>
          <details className="option-group mt-3 rounded-lg border border-white/[0.08] p-3">
          <summary className="cursor-pointer list-none text-sm font-semibold text-zinc-300">Subtitles · {overrides.caption_scale ?? 60}% · {captionStyles.find((style) => style.key === overrides.caption_style)?.label ?? 'Bold Pop'}</summary>
          <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Subtitle language">
            {([{ key: 'hinglish', label: 'Hinglish' }, { key: 'en', label: 'English' }, { key: 'hi', label: 'Hindi' }] as const).map((language) => {
              const active = language.key === 'hinglish' ? !(overrides.language === 'en' || overrides.language === 'hi') : overrides.language === language.key
              return <button key={language.key} type="button" aria-pressed={active} onClick={() => setOverrides((current) => ({ ...current, language: language.key === 'hinglish' ? '' : language.key }))} className={'rounded-lg border px-2 py-2 text-xs font-semibold ' + (active ? 'border-violet-400 bg-violet-500/15 text-violet-200' : 'border-white/[0.08] text-zinc-500 hover:text-white')}>{language.label}</button>
            })}
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">Hinglish auto-detects mixed Hindi/English speech. English/Hindi select the spoken language for transcription.</p>
          <label className="mt-5 block text-xs text-zinc-400">Subtitle exact size · {overrides.caption_scale ?? 60}%<input type="range" min="25" max="110" value={overrides.caption_scale ?? 60} onChange={(event) => setOverrides((current) => ({ ...current, caption_scale: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" /></label>
          <label className="mt-4 block text-xs text-zinc-400">Subtitle animation<select value={overrides.caption_style ?? 'bold_pop'} onChange={(event) => setOverrides((current) => ({ ...current, caption_style: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-zinc-200">{captionStyles.map((style) => <option key={style.key} value={style.key}>{style.label}</option>)}</select></label>
          <p className="mt-4 text-xs text-zinc-400">Subtitle screen position</p>
          <div className="mt-2 grid max-w-48 grid-cols-3 gap-2">
            {CAPTION_POSITIONS.map((position) => <button key={position.key} type="button" title={position.label} aria-label={position.label} aria-pressed={(overrides.caption_position ?? 'bottom_center') === position.key} onClick={() => { const [x, y] = positionCoordinates[position.key]; setOverrides((current) => ({ ...current, caption_position: position.key, caption_x: x, caption_y: y })) }} className={'aspect-square rounded-lg border text-lg ' + ((overrides.caption_position ?? 'bottom_center') === position.key ? 'border-violet-400 bg-violet-500/15 text-violet-200' : 'border-white/[0.08] text-zinc-500 hover:text-white')}>{position.glyph}</button>)}
          </div>
          <label className="mt-4 block text-xs text-zinc-400">Horizontal position · {overrides.caption_x ?? 50}%<input aria-label="Subtitle horizontal position" type="range" min="5" max="95" value={overrides.caption_x ?? positionCoordinates[overrides.caption_position ?? 'bottom_center'][0]} onChange={(event) => setOverrides((current) => ({ ...current, caption_x: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" /></label>
          <label className="mt-3 block text-xs text-zinc-400">Vertical position · {overrides.caption_y ?? 88}%<input aria-label="Subtitle vertical position" type="range" min="5" max="95" value={overrides.caption_y ?? positionCoordinates[overrides.caption_position ?? 'bottom_center'][1]} onChange={(event) => setOverrides((current) => ({ ...current, caption_y: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" /></label>
          </details>
          <details className="option-group mt-3 rounded-lg border border-white/[0.08] p-3">
          <summary className="cursor-pointer list-none text-sm font-semibold text-zinc-300">Channel label · {overrides.channel_name || 'Off'}</summary>
          <label className="mt-4 block text-xs text-zinc-400">Channel name overlay<input value={overrides.channel_name ?? ''} maxLength={64} onChange={(event) => setOverrides((current) => ({ ...current, channel_name: event.target.value }))} placeholder="Your channel name" className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-white placeholder:text-zinc-600" /></label>
          <label className="mt-4 block text-xs text-zinc-400">Channel label position<select value={overrides.channel_position ?? 'top_center'} onChange={(event) => setOverrides((current) => ({ ...current, channel_position: event.target.value as JobSettingsOverrides['channel_position'] }))} className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-zinc-200"><option value="top_left">Top left</option><option value="top_center">Top center</option><option value="top_right">Top right</option></select></label>
          </details>
          <details className="option-group mt-3 rounded-lg border border-violet-400/20 p-3">
            <summary className="cursor-pointer list-none text-sm font-semibold text-violet-200">AI background music · {overrides.music_enabled ? 'On' : 'Off'}</summary>
            <label className="mt-3 flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={overrides.music_enabled ?? false} onChange={(event) => setOverrides((current) => ({ ...current, music_enabled: event.target.checked }))} className="accent-violet-500" />
              Add music under the clip audio
            </label>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">Upload an authorized audio file in the music panel above. StomstunnerStudio finds a strong clip-length section and mixes it into every export.</p>
            <label className="mt-4 block text-xs text-zinc-400">Music level · {overrides.music_volume ?? 20}%
              <input type="range" min="0" max="100" value={overrides.music_volume ?? 20} onChange={(event) => setOverrides((current) => ({ ...current, music_volume: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" />
            </label>
            <label className="mt-4 block text-xs text-zinc-400">Original video audio · {overrides.source_audio_volume ?? 100}%
              <input type="range" min="0" max="150" value={overrides.source_audio_volume ?? 100} onChange={(event) => setOverrides((current) => ({ ...current, source_audio_volume: Number(event.target.value) }))} className="mt-2 w-full accent-violet-500" />
            </label>
            <label className="mt-3 flex items-center gap-2 text-xs text-zinc-400">
              <input type="checkbox" checked={overrides.music_auto_pick ?? true} onChange={(event) => setOverrides((current) => ({ ...current, music_auto_pick: event.target.checked }))} className="accent-violet-500" />
              Smart-pick the most energetic music passage for every clip
            </label>
          </details>

          <div className="mt-6 border-t border-white/[0.07] pt-5">
            <AdvancedOptions
              open={advancedOpen}
              onToggle={() => setAdvancedOpen((value) => !value)}
              overrides={overrides}
              onChange={setOverrides}
            />
          </div>
        </aside>
      </div>

      {error && (
        <div className="mt-5">
          <ErrorNote error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {providers.length > 0 && !usableProvider && (
        <div className="mt-5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-200">
          Selected AI provider ({activeProvider}) is unavailable. Configure it in <a href="/settings" className="font-bold underline">Workspace</a>.
        </div>
      )}

      {ingestProgress && (
        <div className="fixed inset-x-0 bottom-0 z-50 px-4 pb-4 md:px-8">
          <div className="mx-auto max-w-[1180px] rounded-2xl border border-violet-400/20 bg-[#15151a]/95 p-4 shadow-[0_-16px_50px_rgba(0,0,0,.45)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-violet-400 shadow-[0_0_14px_rgba(167,139,250,.9)]" />
                  <p className="truncate text-sm font-semibold text-zinc-100">
                    {ingestProgress.stage}
                  </p>
                </div>
                {ingestProgress.total > 0 && (
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {formatBytes(ingestProgress.downloaded)} / {formatBytes(ingestProgress.total)}
                  </p>
                )}
              </div>
              <span className="numeric text-sm font-bold text-violet-300">
                {Math.round(ingestProgress.percent)}%
              </span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
              {ingestProgress.stage.includes('Merging') || ingestProgress.stage.includes('metadata') ? (
                <div className="progress-sweep h-full w-1/3 rounded-full bg-violet-500" />
              ) : (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-400 transition-[width] duration-300"
                  style={{ width: `${ingestProgress.percent}%` }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      <RecentJobs jobs={jobs} />
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB'
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function AdvancedOptions({
  open,
  onToggle,
  overrides,
  onChange,
}: {
  open: boolean
  onToggle: () => void
  overrides: JobSettingsOverrides
  onChange: (next: JobSettingsOverrides) => void
}) {
  const set = <K extends keyof JobSettingsOverrides>(key: K, value: JobSettingsOverrides[K]) =>
    onChange({ ...overrides, [key]: value })

  return (
    <div className="mt-8">
      <button type="button" onClick={onToggle} className="btn btn-quiet -ml-1">
        <span
          className="inline-block transition-transform duration-300"
          style={{ transform: open ? 'rotate(90deg)' : 'none' }}
          aria-hidden
        >
          ›
        </span>
        {open ? 'Hide options' : 'Options'}
      </button>

      {/* grid-template-rows rather than height, so the reveal animates without
          touching layout properties. */}
      <div
        className="grid transition-[grid-template-rows] duration-400 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
      >
        <div className="overflow-hidden">
          <div className="grid gap-x-8 gap-y-5 pt-5 sm:grid-cols-2">
            <Selector
              label="Whisper model"
              value={overrides.whisper_model ?? ''}
              onChange={(v) => set('whisper_model', v || undefined)}
              options={[
                { value: '', label: 'Use default' },
                { value: 'tiny', label: 'tiny — fastest, roughest' },
                { value: 'base', label: 'base' },
                { value: 'small', label: 'small — balanced' },
                { value: 'medium', label: 'medium' },
                { value: 'large-v3', label: 'large-v3 — slowest, best' },
              ]}
            />
            <NumberField
              label="Max clips"
              value={overrides.max_clips}
              placeholder="10"
              min={1}
              max={50}
              onChange={(v) => set('max_clips', v)}
            />
            <Selector
              label="Moment ranking"
              value={overrides.moment_source ?? 'combined'}
              onChange={(value) =>
                set(
                  'moment_source',
                  value as 'combined' | 'audio' | 'chat' | 'ai',
                )
              }
              options={[
                { value: 'combined', label: 'AI + audio reactions' },
                { value: 'audio', label: 'Audio and speech' },
                { value: 'chat', label: 'Chat reactions' },
                { value: 'ai', label: 'AI highlights only' },
              ]}
            />
            <NumberField
              label="Lead-in (s)"
              value={overrides.lead_in_s}
              placeholder="6"
              min={0}
              max={30}
              onChange={(v) => set('lead_in_s', v)}
            />
            <div className="grid grid-cols-2 gap-4">
              <NumberField
                label="Min length (s)"
                value={overrides.min_duration_s}
                placeholder="20"
                min={5}
                max={300}
                onChange={(v) => set('min_duration_s', v)}
              />
              <NumberField
                label="Max length (s)"
                value={overrides.max_duration_s}
                placeholder="90"
                min={5}
                max={300}
                onChange={(v) => set('max_duration_s', v)}
              />
            </div>
            <label className="flex items-center gap-3 text-sm text-ink-200 sm:col-span-2">
              <input
                type="checkbox"
                checked={overrides.diarization ?? false}
                onChange={(e) => set('diarization', e.target.checked || undefined)}
                className="size-4 accent-sodium-500"
              />
              Multiple speakers — label who is talking, and cut to them
            </label>
          </div>
        </div>
      </div>
    </div>
  )
}

function Selector({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; disabled?: boolean }[]
}) {
  return (
    <label className="block">
      <span className="eyebrow">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="field mt-1 cursor-pointer text-sm"
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            className="bg-ink-850"
          >
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function NumberField({
  label,
  value,
  placeholder,
  min,
  max,
  onChange,
}: {
  label: string
  value: number | undefined
  placeholder: string
  min: number
  max: number
  onChange: (value: number | undefined) => void
}) {
  return (
    <label className="block">
      <span className="eyebrow">{label}</span>
      <input
        type="number"
        className="field numeric mt-1 text-sm"
        placeholder={placeholder}
        value={value ?? ''}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
      />
    </label>
  )
}

function RecentJobs({ jobs }: { jobs: Job[] }) {
  if (jobs.length === 0) return null

  return (
    <section className="rise mt-24" style={{ animationDelay: '240ms' }}>
      <div className="flex items-baseline justify-between border-b border-ink-800 pb-3">
        <h2 className="eyebrow">Recent</h2>
        <span className="numeric text-xs text-ink-600">{jobs.length}</span>
      </div>

      <ul>
        {jobs.map((job) => (
          <li key={job.id}>
            <a
              href={job.status === 'done' ? `/jobs/${job.id}/clips` : `/jobs/${job.id}`}
              className="group grid grid-cols-[1fr_auto] items-baseline gap-4 border-b border-ink-850 py-4 transition-colors duration-200 hover:bg-ink-850/40 sm:grid-cols-[1fr_7rem_6rem_5rem]"
            >
              <span className="truncate text-[0.9375rem] text-ink-200 group-hover:text-ink-100">
                {job.source?.title || 'Untitled'}
              </span>
              <span className="numeric hidden text-xs text-ink-500 sm:block">
                {job.source ? formatDuration(job.source.duration_s) : '—'}
              </span>
              <span className="hidden text-xs text-ink-500 sm:block">{job.provider}</span>
              <StatusTag job={job} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

function StatusTag({ job }: { job: Job }) {
  const tone: Record<string, string> = {
    done: 'text-signal-good',
    failed: 'text-signal-bad',
    running: 'text-sodium-500',
    queued: 'text-ink-400',
    cancelled: 'text-ink-500',
  }
  const label =
    job.status === 'running' ? `${Math.round(job.progress * 100)}%` : job.status

  return (
    <span className={`numeric justify-self-end text-xs ${tone[job.status] ?? 'text-ink-400'}`}>
      {label}
    </span>
  )
}
