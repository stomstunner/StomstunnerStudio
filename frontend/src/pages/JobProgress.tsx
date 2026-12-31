import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import { api, formatDuration } from '../api'
import { ErrorNote } from '../components/ErrorNote'
import { useJobStream } from '../useJobStream'

/** Stage order and labels, mirroring the backend pipeline stage model. */
const STAGES = [
  { key: 'prepare', label: 'Prepare', note: 'Extracting audio and thumbnails' },
  { key: 'transcribe', label: 'Transcribe', note: 'Word-level timing' },
  { key: 'highlights', label: 'Highlights', note: 'Choosing the moments worth cutting' },
  { key: 'reframe', label: 'Reframe', note: 'Tracking the speaker into vertical' },
  { key: 'captions', label: 'Captions', note: 'Building subtitle timing' },
  { key: 'export', label: 'Export', note: 'Rendering clips' },
] as const

export function JobProgress() {
  const { jobId } = useParams()
  const navigate = useNavigate()
  const { job, progress } = useJobStream(jobId)
  const [cancelling, setCancelling] = useState(false)
  const [actionError, setActionError] = useState<Error | null>(null)
  const search = window.location.search
  const manualEditRequested = new URLSearchParams(search).get('manual_edit') === '1'
  const transcriptReady =
    job !== null &&
    (job.progress >= 0.4 ||
      job.status === 'done' ||
      ['highlights', 'reframe', 'captions', 'export'].includes(job.current_stage))

  useEffect(() => {
    if (job?.status === 'done' && !manualEditRequested) {
      // A short hold so the completed state is legible rather than a flash.
      const timer = setTimeout(() => navigate(`/jobs/${job.id}/clips`), 900)
      return () => clearTimeout(timer)
    }
  }, [job?.status, job?.id, manualEditRequested, navigate])

  useEffect(() => {
    if (!manualEditRequested || !job || !transcriptReady) return
    const params = new URLSearchParams({ manual: '1' })
    const currentParams = new URLSearchParams(search)
    for (const key of ['start_s', 'end_s']) {
      const value = currentParams.get(key)
      if (value) params.set(key, value)
    }
    navigate(`/jobs/${job.id}/clips?${params.toString()}`, { replace: true })
  }, [job?.id, manualEditRequested, navigate, search, transcriptReady])

  if (!job) {
    return <p className="pt-24 text-sm text-ink-500">Loading…</p>
  }

  const activeIndex = STAGES.findIndex((s) => s.key === job.current_stage)
  const percent = Math.round((progress?.overall ?? job.progress) * 100)
  const noHighlightsFound =
    job.status === 'failed' &&
    job.current_stage === 'highlights' &&
    job.error?.startsWith('No clips were found.') === true

  const cancel = async () => {
    setCancelling(true)
    setActionError(null)
    try {
      await api.cancelJob(job.id)
    } catch (err) {
      setActionError(err as Error)
    } finally {
      setCancelling(false)
    }
  }

  const setPaused = async (pause: boolean) => {
    setCancelling(true)
    setActionError(null)
    try {
      if (pause) await api.pauseJob(job.id)
      else await api.resumeJob(job.id)
    } catch (err) {
      setActionError(err as Error)
    } finally {
      setCancelling(false)
    }
  }

  const retry = async () => {
    setActionError(null)
    try {
      await api.retryJob(job.id)
      window.location.reload()
    } catch (err) {
      setActionError(err as Error)
    }
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-6 rounded-2xl border border-white/[0.07] bg-[#111114] p-5 md:p-6">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-400">{job.status}</p>
          <h1 className="mt-2 max-w-3xl truncate text-2xl font-bold leading-tight text-white md:text-4xl">
            {job.source?.title || 'Untitled'}
          </h1>
          {job.source && (
            <p className="numeric mt-2 text-xs text-zinc-500">
              {formatDuration(job.source.duration_s)}
              {job.source.width ? ` · ${job.source.width}×${job.source.height}` : ''} ·{' '}
              {job.provider}
            </p>
          )}
        </div>

        <div className="flex items-baseline gap-8">
          <span className="numeric text-5xl font-bold leading-none text-violet-400">
            {percent}
            <span className="text-lg text-zinc-600">%</span>
          </span>
          {(job.status === 'running' || job.status === 'queued') && (
            <>
              <button onClick={() => void setPaused(true)} disabled={cancelling} className="btn btn-ghost">
                Pause
              </button>
              <button onClick={cancel} disabled={cancelling} className="btn btn-ghost">
                {cancelling ? 'Cancelling…' : 'Cancel'}
              </button>
            </>
          )}
          {job.status === 'paused' && (
            <>
              <button onClick={() => void setPaused(false)} disabled={cancelling} className="btn btn-primary">
                Resume
              </button>
              <button onClick={cancel} disabled={cancelling} className="btn btn-ghost">
                {cancelling ? 'Cancelling…' : 'Cancel'}
              </button>
            </>
          )}
          {(job.status === 'failed' || job.status === 'cancelled') && (
            <button onClick={retry} className="btn btn-primary">
              Retry
            </button>
          )}
          {job.status === 'done' && (
            <button onClick={() => navigate(`/jobs/${job.id}/clips`)} className="btn btn-primary">
              Review clips
            </button>
          )}
          {noHighlightsFound && (
            <button onClick={() => navigate(`/jobs/${job.id}/clips`)} className="btn btn-primary">
              Create clip manually
            </button>
          )}
        </div>
      </div>

      {job.error && (
        <div className="mb-5 rounded-2xl border border-red-400/20 bg-red-400/[0.07] p-5">
          <ErrorNote error={new Error(job.error)} />
          <p className="mt-3 text-xs text-ink-500">
            {noHighlightsFound
              ? 'The transcript is ready. You can create a clip manually and continue in the editor, or retry highlight detection.'
              : 'Retrying resumes from the stage that failed — finished stages are not redone.'}
          </p>
        </div>
      )}

      {actionError && (
        <div className="mt-8 max-w-3xl">
          <ErrorNote error={actionError} onDismiss={() => setActionError(null)} />
        </div>
      )}

      <ol className="rounded-2xl border border-white/[0.07] bg-[#111114] px-5">
        {STAGES.map((stage, index) => {
          // A failed job stopped *at* current_stage, so that stage must read as
          // failed rather than as still running — otherwise the checklist claims
          // work is in progress while the banner says it died.
          const failedHere =
            (job.status === 'failed' || job.status === 'cancelled') && index === activeIndex

          const state =
            job.status === 'done' || (activeIndex >= 0 && index < activeIndex)
              ? 'done'
              : failedHere
                ? 'stopped'
                : index === activeIndex && (job.status === 'running' || job.status === 'paused')
                  ? 'active'
                  : 'pending'

          const fraction =
            state === 'done' ? 1 : state === 'active' ? (progress?.stageProgress ?? 0) : 0

          return (
            <li
              key={stage.key}
              className="grid grid-cols-[2.5rem_1fr] items-start gap-x-5 border-b border-white/[0.07] py-5 last:border-0"
              style={{ animationDelay: `${index * 55}ms` }}
            >
              <span
                className={[
                  'numeric pt-0.5 text-xs',
                  state === 'done'
                    ? 'text-signal-good'
                    : state === 'stopped'
                      ? 'text-signal-bad'
                      : state === 'active'
                        ? 'text-sodium-500'
                        : 'text-ink-600',
                ].join(' ')}
              >
                {state === 'done' ? '✓' : state === 'stopped' ? '✕' : String(index + 1).padStart(2, '0')}
              </span>

              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span
                    className={[
                      'text-[0.9375rem]',
                      state === 'pending' ? 'text-ink-600' : 'text-ink-100',
                    ].join(' ')}
                  >
                    {stage.label}
                  </span>
                  <span
                    className={`text-xs ${state === 'stopped' ? 'text-signal-bad' : 'text-ink-500'}`}
                  >
                    {state === 'stopped'
                      ? job.status === 'cancelled'
                        ? 'cancelled here'
                        : 'failed here'
                      : state === 'active'
                        ? job.status === 'paused' ? 'Paused' : (progress?.message ?? stage.note)
                        : stage.note}
                  </span>
                </div>

                {/* A hairline that fills. No track chrome — the rule below the
                    row already provides the container. */}
                <div className="mt-3 h-px w-full bg-ink-800">
                  <div
                    className="h-px origin-left bg-sodium-500 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{ transform: `scaleX(${fraction})` }}
                  />
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
