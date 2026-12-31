import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import {
  api,
  formatBytes,
  formatDuration,
  type CaptionStyle,
  type Clip,
  type CropPath,
  type Job,
  type MusicSegmentSuggestion,
  type Source,
  type VideoPreset,
  type Word,
} from '../api'
import { CaptionEditor } from '../components/CaptionEditor'
import { ClipPlayer } from '../components/ClipPlayer'
import { ErrorNote } from '../components/ErrorNote'
import { TrimBar } from '../components/TrimBar'
import { ReviewHeaderContext } from '../components/ReviewHeaderContext'
import { useJobStream } from '../useJobStream'

const RATIOS = ['9:16', '1:1', '16:9'] as const
const CAPTION_POSITIONS: { key: Clip['caption_position']; glyph: string; label: string }[] = [
  { key: 'top_left', glyph: '↖', label: 'Top left' },
  { key: 'top_center', glyph: '↑', label: 'Top center' },
  { key: 'top_right', glyph: '↗', label: 'Top right' },
  { key: 'center_left', glyph: '←', label: 'Center left' },
  { key: 'center', glyph: '•', label: 'Center' },
  { key: 'center_right', glyph: '→', label: 'Center right' },
  { key: 'bottom_left', glyph: '↙', label: 'Bottom left' },
  { key: 'bottom_center', glyph: '↓', label: 'Bottom center' },
  { key: 'bottom_right', glyph: '↘', label: 'Bottom right' },
]
const POSITION_COORDINATES: Record<string, [number, number]> = {
  top_left: [10, 12], top_center: [50, 12], top_right: [90, 12],
  center_left: [10, 50], center: [50, 50], center_right: [90, 50],
  bottom_left: [10, 88], bottom_center: [50, 88], bottom_right: [90, 88],
}
const FRAME_MODES = [
  { key: 'crop', label: 'Fill frame', hint: 'Crop to fill the selected ratio' },
  { key: 'fit', label: 'Fit on black', hint: 'Keep the full source over pure black' },
  { key: 'blur_background', label: 'Blurred background', hint: 'Fill the frame with a soft blurred copy' },
  { key: 'solid_background', label: 'Solid background', hint: 'Choose a color behind the full video' },
  { key: 'gameplay', label: 'Gaming · facecam + gameplay', hint: 'Tracked facecam on top, full gameplay below' },
  { key: 'podcast_split', label: 'Podcast · speaker split', hint: 'Two detected speakers get separate tracked panels' },
] as const
const VIDEO_LOOKS = [
  { key: 'original', label: 'Original', note: 'Source colors, unchanged' },
  { key: 'gaming_pop', label: 'Gaming Pop', note: 'Vivid gameplay and reactions' },
  { key: 'cinematic', label: 'Cinematic', note: 'Deep, film-like contrast' },
  { key: 'romantic_warm', label: 'Warm Romance', note: 'Soft warm people and travel look' },
  { key: 'crisp_hd', label: 'Crisp HD', note: 'Subtle sharpen and clean contrast' },
  { key: 'pro_clean', label: 'Professional Clean', note: 'Natural, restrained color' },
  { key: 'neon', label: 'Neon', note: 'Cool vivid tech and gaming look' },
  { key: 'vintage_film', label: 'Vintage Film', note: 'Warm, soft faded tone' },
  { key: 'moody', label: 'Moody Contrast', note: 'Cool dramatic shadows' },
  { key: 'golden_hour', label: 'Golden Hour', note: 'Gentle golden warmth' },
  { key: 'mono_drama', label: 'Mono Drama', note: 'Crisp black and white' },
  { key: 'blue_steel', label: 'Blue Steel', note: 'Cool blue shadows, clear highlights' },
  { key: 'crimson_arena', label: 'Crimson Arena', note: 'Red shadows with punchy contrast' },
  { key: 'teal_orange', label: 'Teal & Orange', note: 'Cinematic cool shadows, warm skin' },
  { key: 'night_ops', label: 'Night Ops', note: 'Readable dark scenes with cool lift' },
  { key: 'esports_hdr', label: 'Esports HDR', note: 'Vivid detail for competitive play' },
  { key: 'high_voltage', label: 'High Voltage', note: 'Electric blue and magenta accents' },
] as const

export function Review() {
  const { jobId } = useParams()
  const navigate = useNavigate()
  const { job: progressJob } = useJobStream(jobId)
  const setReviewHeader = useContext(ReviewHeaderContext)
  const [job, setJob] = useState<Job | null>(null)
  const [clips, setClips] = useState<Clip[]>([])
  const [styles, setStyles] = useState<CaptionStyle[]>([])
  const [presets, setPresets] = useState<VideoPreset[]>([])
  const [presetChoice, setPresetChoice] = useState('')
  const [openOptions, setOpenOptions] = useState<Set<string>>(() => new Set(['subtitle-look']))
  const [showPresetSave, setShowPresetSave] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showManualForm, setShowManualForm] = useState(
    () => new URLSearchParams(window.location.search).get('manual') === '1',
  )
  const [manualStart, setManualStart] = useState(
    () => new URLSearchParams(window.location.search).get('start_s') ?? '0',
  )
  const [manualEnd, setManualEnd] = useState(
    () => new URLSearchParams(window.location.search).get('end_s') ?? '30',
  )
  const [manualTitle, setManualTitle] = useState('Manual clip')
  const [creatingManualClip, setCreatingManualClip] = useState(false)
  const [manualClipError, setManualClipError] = useState<Error | null>(null)
  const [words, setWords] = useState<Word[]>([])
  const [cropPath, setCropPath] = useState<CropPath | null>(null)
  const [wordsDirty, setWordsDirty] = useState(false)
  const [savingWords, setSavingWords] = useState(false)
  const [exporting, setExporting] = useState<Set<string>>(new Set())
  const [deletingMedia, setDeletingMedia] = useState<Set<string>>(new Set())
  const [generatingMetadata, setGeneratingMetadata] = useState(false)
  const [writeSrt, setWriteSrt] = useState(false)
  const [musicEnabled, setMusicEnabled] = useState(false)
  const [musicSource, setMusicSource] = useState<Source | null>(null)
  const [musicSourceId, setMusicSourceId] = useState('')
  const [musicLibrary, setMusicLibrary] = useState<Source[]>([])
  const [musicImporting, setMusicImporting] = useState(false)
  const [musicVolume, setMusicVolume] = useState(20)
  const [sourceAudioVolume, setSourceAudioVolume] = useState(100)
  const [musicAutoPick, setMusicAutoPick] = useState(true)
  const [musicStarts, setMusicStarts] = useState<Record<string, number>>({})
  const [musicSuggestion, setMusicSuggestion] = useState<MusicSegmentSuggestion | null>(null)
  const [musicAnalyzing, setMusicAnalyzing] = useState(false)
  const [musicSuggestionError, setMusicSuggestionError] = useState('')
  const [musicRetryKey, setMusicRetryKey] = useState(0)
  const [exportNotice, setExportNotice] = useState<{ clipId: string; message: string; url?: string } | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [queueWidth, setQueueWidth] = useState(260)
  const [optionsWidth, setOptionsWidth] = useState(360)
  const reviewColumnsRef = useRef<HTMLDivElement>(null)
  const resizeDragRef = useRef<{ side: 'queue' | 'options'; lastX: number } | null>(null)

  const startColumnResize = (side: 'queue' | 'options', event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeDragRef.current = { side, lastX: event.clientX }
  }

  const moveColumnResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag) return
    const delta = event.clientX - drag.lastX
    drag.lastX = event.clientX
    const width = reviewColumnsRef.current?.clientWidth ?? window.innerWidth
    const minPreview = 360
    const fixedSpace = 48 + 16 // grid gaps and both 8px drag handles
    if (drag.side === 'queue') {
      setQueueWidth((current) => Math.max(190, Math.min(width - optionsWidth - minPreview - fixedSpace, current + delta)))
    } else {
      setOptionsWidth((current) => Math.max(280, Math.min(width - queueWidth - minPreview - fixedSpace, current - delta)))
    }
  }

  const endColumnResize = () => { resizeDragRef.current = null }

  const toggleOption = useCallback((id: string, isOpen: boolean) => {
    setOpenOptions((current) => {
      const next = new Set(current)
      if (isOpen) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  useEffect(() => {
    if (!jobId) return
    void Promise.all([api.getJob(jobId), api.listClips(jobId), api.captionStyles(), api.listPresets(), api.listSources()])
      .then(([loadedJob, loadedClips, loadedStyles, loadedPresets, loadedSources]) => {
        setJob(loadedJob)
        if (!new URLSearchParams(window.location.search).has('end_s')) {
          setManualEnd(String(Math.min(30, loadedJob.source?.duration_s ?? 30)))
        }
        const audio = loadedJob.audio_settings
        setMusicEnabled(audio?.music_enabled ?? false)
        setMusicVolume(audio?.music_volume ?? 20)
        setSourceAudioVolume(audio?.source_audio_volume ?? 100)
        setMusicAutoPick(audio?.music_auto_pick ?? true)
        setMusicSourceId(audio?.background_music_source_id ?? '')
        if (audio?.background_music_source_id) {
          void api.getSource(audio.background_music_source_id).then((source) => {
            setMusicSource(source)
            setMusicSourceId(source.id)
          }).catch(() => {
            setMusicSource(null)
          })
        } else {
          setMusicSource(null)
          setMusicSourceId('')
        }
        setClips(loadedClips)
        setStyles(loadedStyles)
        setPresets(loadedPresets)
        setMusicLibrary(loadedSources.filter((source) => source.type === 'upload' && source.has_audio && !source.has_video))
        const requestedClip = new URLSearchParams(window.location.search).get('clip_id')
        setSelectedId((current) =>
          loadedClips.find((clip) => clip.id === requestedClip)?.id ?? current ?? loadedClips[0]?.id ?? null,
        )
      })
      .catch((err) => setError(err as Error))
  }, [jobId])

  useEffect(() => {
    if (!jobId || progressJob?.status !== 'done') return
    void api.listClips(jobId)
      .then((latest) => {
        setClips(latest)
        setSelectedId((current) => current ?? latest[0]?.id ?? null)
      })
      .catch((err) => setError(err as Error))
  }, [jobId, progressJob?.status])

  const selected = useMemo(
    () => clips.find((clip) => clip.id === selectedId) ?? null,
    [clips, selectedId],
  )

  const musicSelectionKey = selected && musicSourceId ? `${selected.id}:${musicSourceId}` : ''
  const musicStart = musicSelectionKey
    ? musicStarts[musicSelectionKey] ?? musicSuggestion?.start_s ?? 0
    : 0
  const setMusicStart = (start: number) => {
    if (!musicSelectionKey) return
    setMusicStarts((current) => ({ ...current, [musicSelectionKey]: start }))
  }

  const deleteExportFile = async (clip: Clip, exportId: string) => {
    if (!window.confirm('Permanently delete this rendered video file from this computer?')) return
    setDeletingMedia((current) => new Set(current).add(exportId))
    try {
      await api.deleteExport(clip.id, exportId)
      setClips((current) => current.map((item) => item.id === clip.id
        ? { ...item, exports: item.exports.filter((record) => record.id !== exportId) }
        : item))
    } catch (err) { setError(err as Error) }
    finally { setDeletingMedia((current) => { const next = new Set(current); next.delete(exportId); return next }) }
  }

  const deleteMusicFile = async () => {
    if (!musicSource) return
    if (!window.confirm('Delete this imported soundtrack file from this computer? Jobs using it will have background music switched off.')) return
    setDeletingMedia((current) => new Set(current).add(musicSource.id))
    try {
      await api.deleteAudioSource(musicSource.id)
      setMusicLibrary((current) => current.filter((source) => source.id !== musicSource.id))
      setMusicSource(null)
      setMusicSourceId('')
      setMusicEnabled(false)
      setMusicSuggestion(null)
    } catch (err) { setError(err as Error) }
    finally { setDeletingMedia((current) => { const next = new Set(current); next.delete(musicSource.id); return next }) }
  }

  useEffect(() => {
    if (!selected || !musicSourceId) {
      setMusicSuggestion(null)
      setMusicSuggestionError('')
      return
    }
    let cancelled = false
    setMusicSuggestion(null)
    setMusicSuggestionError('')
    setMusicAnalyzing(true)
    void api.suggestMusicSegment(selected.id, musicSourceId)
      .then((suggestion) => {
        if (cancelled) return
        setMusicSuggestion(suggestion)
        if (musicAutoPick) {
          setMusicStarts((current) => ({
            ...current,
            [`${selected.id}:${musicSourceId}`]: suggestion.start_s,
          }))
        }
      })
      .catch((err) => {
        if (!cancelled) setMusicSuggestionError(err instanceof Error ? err.message : 'Could not analyze this soundtrack.')
      })
      .finally(() => {
        if (!cancelled) setMusicAnalyzing(false)
      })
    return () => { cancelled = true }
  }, [selected?.id, musicSourceId, musicAutoPick, musicRetryKey])

  useEffect(() => {
    if (!selected) return
    setWordsDirty(false)
    api
      .getClipWords(selected.id)
      .then(setWords)
      .catch(() => setWords([]))
    // 404 is expected for audio-only sources and jobs that never reframed; the
    // player falls back to a centre crop, matching what the renderer does.
    api
      .getCropPath(selected.id)
      .then(setCropPath)
      .catch(() => setCropPath(null))
  }, [selected?.id])

  const patchClip = useCallback((updated: Clip) => {
    setClips((current) => current.map((clip) => (clip.id === updated.id ? updated : clip)))
  }, [])

  const saveCaptionPosition = async (
    clipId: string,
    patch: Pick<Clip, 'caption_x' | 'caption_y'>,
  ) => {
    try {
      patchClip(await api.patchCaptions(clipId, patch))
    } catch (err) {
      setError(err as Error)
    }
  }

  const saveFrameScale = async (clipId: string, frame_scale: number) => {
    try {
      patchClip(await api.patchCaptions(clipId, { frame_scale }))
    } catch (err) {
      setError(err as Error)
    }
  }

  const saveFrameTransform = async (
    clipId: string,
    patch: Partial<Pick<Clip, 'face_scale' | 'face_x' | 'face_y' | 'game_scale' | 'game_x' | 'game_y'>>,
  ) => {
    try {
      patchClip(await api.patchCaptions(clipId, patch))
    } catch (err) {
      setError(err as Error)
    }
  }

  const setStatus = async (clip: Clip, status: Clip['status']) => {
    try {
      patchClip(await api.patchClip(clip.id, { status }))
    } catch (err) {
      setError(err as Error)
    }
  }

  const commitTrim = async (start: number, end: number) => {
    if (!selected) return
    try {
      patchClip(await api.patchClip(selected.id, { start_s: start, end_s: end }))
      setWords(await api.getClipWords(selected.id))
    } catch (err) {
      setError(err as Error)
    }
  }

  const saveWords = async () => {
    if (!selected) return
    setSavingWords(true)
    try {
      patchClip(await api.patchCaptions(selected.id, { words }))
      setWordsDirty(false)
    } catch (err) {
      setError(err as Error)
    } finally {
      setSavingWords(false)
    }
  }

  const setStyle = async (clip: Clip, styleKey: string) => {
    try {
      patchClip(await api.patchCaptions(clip.id, { caption_style: styleKey }))
    } catch (err) {
      setError(err as Error)
    }
  }

  const setVideoLook = async (clip: Clip, lookKey: string) => {
    const previous = clip.video_filter
    // Apply the look to the live preview immediately; keep the selection if
    // the save succeeds, and roll it back with an error if persistence fails.
    setClips((current) => current.map((item) => item.id === clip.id ? { ...item, video_filter: lookKey } : item))
    setError(null)
    try {
      patchClip(await api.patchCaptions(clip.id, { video_filter: lookKey }))
    } catch (err) {
      setClips((current) => current.map((item) => item.id === clip.id && item.video_filter === lookKey
        ? { ...item, video_filter: previous }
        : item))
      setError(err as Error)
    }
  }

  const setRatio = async (clip: Clip, ratio: string) => {
    try {
      patchClip(await api.patchCaptions(clip.id, { ratio }))
    } catch (err) {
      setError(err as Error)
    }
  }

  const presetSettings = (clip: Clip) => ({
    ratio: clip.ratio,
    caption_style: clip.caption_style,
    caption_scale: clip.caption_scale,
    caption_position: clip.caption_position,
    caption_x: clip.caption_x,
    caption_y: clip.caption_y,
    frame_mode: clip.frame_mode,
    frame_scale: clip.frame_scale,
    face_scale: clip.face_scale,
    face_x: clip.face_x,
    face_y: clip.face_y,
    game_scale: clip.game_scale,
    game_x: clip.game_x,
    game_y: clip.game_y,
    frame_background: clip.frame_background,
    video_filter: clip.video_filter,
    channel_name: clip.channel_name,
    channel_position: clip.channel_position,
  })

  const applyPreset = async (presetId: string, toAll = false) => {
    const preset = presets.find((item) => item.id === presetId)
    if (!preset || !selected) return
    const targets = toAll ? clips : [selected]
    try {
      const updated = await Promise.all(targets.map((clip) => api.patchCaptions(clip.id, preset.settings)))
      setClips((current) => current.map((clip) => updated.find((item) => item.id === clip.id) ?? clip))
      setPresetChoice(presetId)
    } catch (err) {
      setError(err as Error)
    }
  }

  const savePreset = async () => {
    if (!selected || !presetName.trim()) return
    try {
      const preset = await api.createPreset(presetName.trim(), presetSettings(selected))
      setPresets((current) => [...current.filter((item) => item.id !== preset.id), preset])
      setPresetChoice(preset.id)
      setPresetName('')
      setShowPresetSave(false)
    } catch (err) {
      setError(err as Error)
    }
  }

  const exportClip = async (clip: Clip) => {
    setExporting((current) => new Set(current).add(clip.id))
    setExportNotice(null)
    setError(null)
    try {
      const result = await api.exportClip(clip.id, {
        ratio: clip.ratio,
        style: clip.caption_style,
        caption_scale: clip.caption_scale,
        caption_position: clip.caption_position,
        caption_x: clip.caption_x,
        caption_y: clip.caption_y,
        frame_mode: clip.frame_mode,
        frame_scale: clip.frame_scale,
        face_scale: clip.face_scale,
        face_x: clip.face_x,
        face_y: clip.face_y,
        game_scale: clip.game_scale,
        game_x: clip.game_x,
        game_y: clip.game_y,
        frame_background: clip.frame_background,
        video_filter: clip.video_filter,
        channel_name: clip.channel_name,
        channel_position: clip.channel_position,
        write_srt: writeSrt,
        music_enabled: musicEnabled,
        background_music_source_id: musicEnabled ? musicSourceId || undefined : undefined,
        music_volume: musicVolume,
        source_audio_volume: sourceAudioVolume,
        music_auto_pick: musicAutoPick,
        music_start_s: musicEnabled && !musicAutoPick ? musicStart : undefined,
      })
      patchClip(await api.getClip(clip.id))
      setExportNotice({ clipId: clip.id, message: 'Export complete. Your rendered clip is ready.', url: result.download_url })
    } catch (err) {
      setError(err as Error)
      setExportNotice({ clipId: clip.id, message: err instanceof Error ? err.message : 'Export failed. Please try again.' })
    } finally {
      setExporting((current) => {
        const next = new Set(current)
        next.delete(clip.id)
        return next
      })
    }
  }

  const exportKept = async () => {
    const targets = clips.filter((clip) => clip.status === 'kept')
    for (const clip of targets) await exportClip(clip)
  }

  const createManualClip = async () => {
    if (!jobId) return
    setCreatingManualClip(true)
    setManualClipError(null)
    try {
      const clip = await api.createManualClip(jobId, {
        start_s: Number(manualStart),
        end_s: Number(manualEnd),
        title: manualTitle,
      })
      setClips((current) => [...current, clip])
      setSelectedId(clip.id)
      setShowManualForm(false)
    } catch (err) {
      setManualClipError(err as Error)
    } finally {
      setCreatingManualClip(false)
    }
  }

  const keptCount = clips.filter((clip) => clip.status === 'kept').length
  const exportKeptRef = useRef<() => Promise<void>>(async () => {})
  exportKeptRef.current = exportKept
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const onBackToJobs = useCallback(() => navigateRef.current('/'), [])
  const onExportKept = useCallback(() => { void exportKeptRef.current() }, [])
  const exportDisabled = keptCount === 0 || (musicEnabled && !musicSourceId)
  const headerTitle = job?.source?.title || 'Untitled'
  useEffect(() => {
    if (!setReviewHeader) return
    setReviewHeader({ title: headerTitle, clipCount: clips.length, keptCount, exportDisabled, onBack: onBackToJobs, onExportKept })
    return () => setReviewHeader(null)
  }, [setReviewHeader, headerTitle, clips.length, keptCount, exportDisabled, onBackToJobs, onExportKept])
  const activeStyle = styles.find((style) => style.key === selected?.caption_style)
  const timingIssues = selected ? auditCaptionTiming(words, selected.start_s, selected.end_s) : []

  if (error && clips.length === 0) {
    return (
      <div className="max-w-3xl pt-24">
        <ErrorNote error={error} />
      </div>
    )
  }

  if (!job) return <p className="pt-24 text-sm text-ink-500">Loading…</p>

  return (
    <div className="review-page flex h-full min-h-0 flex-col gap-3">

      {error && (
        <div className="max-w-3xl shrink-0">
          <ErrorNote error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {clips.length === 0 ? (
        <EmptyState
          duration={job.source?.duration_s ?? 0}
          start={manualStart}
          end={manualEnd}
          title={manualTitle}
          creating={creatingManualClip}
          error={manualClipError}
          onStartChange={setManualStart}
          onEndChange={setManualEnd}
          onTitleChange={setManualTitle}
          onDismissError={() => setManualClipError(null)}
          onCreate={() => void createManualClip()}
        />
      ) : (
        <>
        {showManualForm && (
          <ManualClipForm
            duration={job.source?.duration_s ?? 0}
            start={manualStart}
            end={manualEnd}
            title={manualTitle}
            creating={creatingManualClip}
            error={manualClipError}
            onStartChange={setManualStart}
            onEndChange={setManualEnd}
            onTitleChange={setManualTitle}
            onDismissError={() => setManualClipError(null)}
            onCreate={() => void createManualClip()}
          />
        )}
        <div ref={reviewColumnsRef} className="review-columns grid min-h-0 flex-1 overflow-hidden" style={{ '--review-queue-width': `${queueWidth}px`, '--review-options-width': `${optionsWidth}px` } as import('react').CSSProperties}>
          {/* Clip picker */}
          <section className="review-queue review-pane flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-violet-400/15 bg-[#10121b]/90 p-3">
            <div className="mb-2 flex shrink-0 items-center justify-between border-b border-white/[0.07] pb-2">
              <p className="eyebrow">Clip queue</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setManualClipError(null)
                    setShowManualForm((open) => !open)
                  }}
                  className="rounded-full border border-violet-300/20 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-400/10"
                >
                  {showManualForm ? 'Close' : '+ Manual clip'}
                </button>
                <span className="rounded-full border border-violet-300/20 bg-violet-400/10 px-2 py-1 text-[10px] text-violet-200">{clips.length} clips</span>
              </div>
            </div>
            <ul className="review-scroll min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pr-1">
              {clips.map((clip, index) => (
                <li key={clip.id}>
                  <ClipRow
                    clip={clip}
                    index={index}
                    selected={clip.id === selectedId}
                    onSelect={() => setSelectedId(clip.id)}
                    onKeep={() =>
                      setStatus(clip, clip.status === 'kept' ? 'candidate' : 'kept')
                    }
                    onDiscard={() =>
                      setStatus(clip, clip.status === 'discarded' ? 'candidate' : 'discarded')
                    }
                  />
                </li>
              ))}
            </ul>
          </section>

          <div className="review-resize-handle" role="separator" aria-label="Resize clip queue and preview" aria-orientation="vertical" tabIndex={0} onPointerDown={(event) => startColumnResize('queue', event)} onPointerMove={moveColumnResize} onPointerUp={endColumnResize} onPointerCancel={endColumnResize} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setQueueWidth((current) => Math.max(190, current + (event.key === 'ArrowRight' ? 20 : -20))) } }} />

          <main className="review-preview review-pane review-scroll min-h-0 min-w-0 space-y-6 overflow-y-auto overscroll-contain rounded-2xl border border-cyan-300/10 bg-[#0d1018]/90 p-4">
          <div className="sticky top-0 z-10 -mx-1 flex items-center justify-between border-b border-white/[0.07] bg-[#0d1018]/95 px-1 pb-2 backdrop-blur">
            <p className="eyebrow">Preview & transcript</p>
            <span className="max-w-[55%] truncate text-xs text-zinc-400">{selected?.title || 'Choose a clip'}</span>
          </div>
          <section className="min-w-0 space-y-6">
            {selected && jobId && (
              <>
                <ClipPlayer
                  src={api.mediaUrl(jobId)}
                  startS={selected.start_s}
                  endS={selected.end_s}
                  words={words}
                  style={activeStyle}
                  ratio={selected.ratio}
                  frameMode={selected.frame_mode}
                  captionScale={selected.caption_scale}
                  captionPosition={selected.caption_position}
                  captionX={selected.caption_x}
                  captionY={selected.caption_y}
                  frameScale={selected.frame_scale}
                  faceScale={selected.face_scale}
                  faceX={selected.face_x}
                  faceY={selected.face_y}
                  gameScale={selected.game_scale}
                  gameX={selected.game_x}
                  gameY={selected.game_y}
                  frameBackground={selected.frame_background}
                  videoFilter={selected.video_filter}
                  channelName={selected.channel_name}
                  channelPosition={selected.channel_position}
                  cropPath={cropPath}
                  hasAudio={job.source?.has_audio ?? true}
                />
                <TrimBar
                  words={words}
                  startS={selected.start_s}
                  endS={selected.end_s}
                  originalStart={selected.start_s}
                  originalEnd={selected.end_s}
                  onCommit={commitTrim}
                />
              </>
            )}
          </section>


          {/* Transcript and clip explanation follow the video preview. */}
          <section className="min-w-0 space-y-8">
            {selected && (
              <>
                <div>
                  <p className="eyebrow">Why this clip</p>
                  <p className="mt-2 max-w-prose text-[0.9375rem] leading-relaxed text-ink-300">
                    {selected.reason || 'No rationale returned for this clip.'}
                  </p>
                  {selected.hook && (
                    <p className="mt-3 border-l-2 border-ink-700 pl-3 font-display text-lg italic text-ink-200">
                      “{selected.hook}”
                    </p>
                  )}
                </div>

                <CaptionEditor
                  words={words}
                  onChange={(next) => {
                    setWords(next)
                    setWordsDirty(true)
                  }}
                  onSave={saveWords}
                  saving={savingWords}
                  dirty={wordsDirty}
                />

                <div className={`rounded-md border px-3 py-2 text-xs ${timingIssues.length || words.length === 0 ? 'border-amber-500/40 bg-amber-500/5 text-amber-200' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200'}`}>
                  <strong>{words.length === 0 ? 'No word timings to check' : timingIssues.length ? `Timing check: ${timingIssues.length} issue${timingIssues.length === 1 ? '' : 's'}` : 'Audio timing checked'}</strong>
                  <p className="mt-1 text-ink-400">{words.length === 0 ? 'There is no word-level transcript for this clip.' : `Word timestamps come from the audio transcript. ${timingIssues[0] ?? 'Cue order and clip boundaries look good.'}`}</p>
                </div>

              </>
            )}
          </section>

          </main>
          <div className="review-resize-handle" role="separator" aria-label="Resize preview and edit options" aria-orientation="vertical" tabIndex={0} onPointerDown={(event) => startColumnResize('options', event)} onPointerMove={moveColumnResize} onPointerUp={endColumnResize} onPointerCancel={endColumnResize} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setOptionsWidth((current) => Math.max(280, current + (event.key === 'ArrowLeft' ? 20 : -20))) } }} />

          <aside className="review-options review-pane review-pane-options review-scroll min-h-0 min-w-0 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-violet-300/15 bg-[#11101a]/95 p-3">
            <div className="sticky top-0 z-10 -mx-1 rounded-xl border border-violet-300/15 bg-[#151321]/95 px-3 py-2.5 backdrop-blur">
              <p className="eyebrow text-violet-200">Edit & export</p>
              <p className="mt-1 truncate text-xs text-ink-500">{selected?.title || 'Untitled clip'}</p>
            </div>
            {selected && <>
                <details className="option-group rounded-lg border border-violet-400/20 bg-violet-500/[0.04] p-3" open={musicEnabled || undefined}>
                  <summary className="cursor-pointer list-none text-sm font-semibold text-violet-200">Audio bed Â· {musicEnabled ? musicSource?.title || 'On' : 'Off'}</summary>
                  <label className="mt-3 flex items-center gap-2 text-xs text-ink-300">
                    <input type="checkbox" checked={musicEnabled} onChange={(event) => setMusicEnabled(event.target.checked)} className="accent-violet-500" />
                    Add background music to this clip
                  </label>
                  <label className="mt-3 block text-xs text-ink-400">Upload an authorized audio file
                    <input aria-label="Upload background music file" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg" disabled={musicImporting} onChange={async (event) => {
                      const file = event.target.files?.[0]
                      event.currentTarget.value = ""
                      if (!file) return
                      setMusicImporting(true)
                      setError(null)
                      try {
                        const source = await api.uploadSource(file)
                        if (!source.has_audio) throw new Error("This file has no readable audio track. Choose another audio file.")
                        setMusicLibrary((current) => [source, ...current.filter((item) => item.id !== source.id)])
                        setMusicSource(source)
                        setMusicSourceId(source.id)
                        setMusicEnabled(true)
                      } catch (err) { setError(err as Error) } finally { setMusicImporting(false) }
                    }} className="mt-2 block w-full text-xs text-ink-400 file:mr-3 file:rounded-md file:border-0 file:bg-violet-500/15 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-violet-200" />
                  </label>
                  {musicLibrary.length > 0 && <label className="mt-3 block text-xs text-ink-400">Select a track from this computer
                    <select aria-label="Choose a soundtrack from the local music library" value={musicSourceId} onChange={(event) => {
                      const source = musicLibrary.find((item) => item.id === event.target.value) ?? null
                      setMusicSource(source)
                      setMusicSourceId(source?.id ?? '')
                      if (source) setMusicEnabled(true)
                    }} className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2.5 text-xs text-ink-200">
                      <option value="">Choose an imported track…</option>
                      {musicLibrary.map((source) => <option key={source.id} value={source.id}>{source.title} · {formatDuration(source.duration_s)}</option>)}
                    </select>
                  </label>}
                  {musicImporting && <p className="mt-2 text-[11px] text-violet-200">Importing and checking soundtrack...</p>}
                  {!musicSource && <p className="mt-2 text-[11px] leading-5 text-amber-200/80">YouTube music links cannot be imported here. Upload an audio track you own or are licensed to use, then choose it above or use Smart pick / Manual range.</p>}
                  {musicSource && <>
                    <p className="mt-2 truncate text-[11px] text-emerald-300">Ready Â· {musicSource.title} Â· {formatDuration(musicSource.duration_s)}</p>
                    <audio className="mt-3 h-9 w-full" controls preload="metadata" src={api.sourceMediaUrl(musicSource.id)} />
                    <button type="button" className="btn btn-quiet mt-1 text-xs text-rose-300" disabled={deletingMedia.has(musicSource.id)} onClick={() => void deleteMusicFile()}>{deletingMedia.has(musicSource.id) ? 'Deleting local audio…' : 'Delete imported audio from this computer'}</button>
                    <label className="mt-3 block text-xs text-ink-400">Music volume Â· {musicVolume}%
                      <input aria-label="Background music volume" type="range" min="0" max="100" value={musicVolume} onChange={(event) => setMusicVolume(Number(event.target.value))} className="mt-2 w-full accent-violet-500" />
                    </label>
                    <label className="mt-3 block text-xs text-ink-400">Original video volume Â· {sourceAudioVolume}%
                      <input aria-label="Original video audio volume" type="range" min="0" max="150" value={sourceAudioVolume} onChange={(event) => setSourceAudioVolume(Number(event.target.value))} className="mt-2 w-full accent-violet-500" />
                    </label>
                    <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1">
                      <button type="button" aria-pressed={musicAutoPick} onClick={() => setMusicAutoPick(true)} className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition ${musicAutoPick ? 'bg-violet-500/20 text-violet-100 shadow-[0_0_18px_rgba(139,92,246,.12)]' : 'text-ink-500 hover:text-ink-200'}`}>Smart pick · Recommended</button>
                      <button type="button" aria-pressed={!musicAutoPick} onClick={() => setMusicAutoPick(false)} className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition ${!musicAutoPick ? 'bg-violet-500/20 text-violet-100 shadow-[0_0_18px_rgba(139,92,246,.12)]' : 'text-ink-500 hover:text-ink-200'}`}>Manual range</button>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-semibold uppercase tracking-[0.16em] text-ink-500">Music segment</span>
                      <span className="numeric text-violet-200">{formatDuration(musicAutoPick ? (musicSuggestion?.start_s ?? musicStart) : musicStart)} – {formatDuration(musicAutoPick ? (musicSuggestion?.end_s ?? Math.min(musicSource.duration_s, musicStart + selected.duration_s)) : Math.min(musicSource.duration_s, musicStart + selected.duration_s))} <span className="text-ink-500">· clip {formatDuration(selected.duration_s)}</span></span>
                    </div>
                    <div className="audio-timeline relative mt-2 h-[68px] overflow-hidden rounded-xl border border-violet-300/15 bg-[#090a11]" aria-label="Soundtrack timeline preview">
                      <div className="absolute inset-0 flex items-center justify-between gap-[2px] px-1.5 opacity-75">
                        {(musicSuggestion?.waveform ?? []).map((level, index) => <span key={index} className="min-w-0 flex-1 rounded-full bg-gradient-to-t from-violet-700/70 via-violet-400 to-cyan-200/80" style={{ height: `${Math.max(8, level * 78)}%` }} />)}
                      </div>
                      {musicSuggestion && <div className={`audio-timeline-selection absolute inset-y-0 z-[1] border-x-2 border-violet-200/90 bg-violet-400/20 ${musicAutoPick ? 'audio-selection-pulse' : ''}`} style={{ left: `${Math.min(100, ((musicAutoPick ? musicSuggestion.start_s : musicStart) / Math.max(0.01, musicSource.duration_s)) * 100)}%`, width: `${Math.max(1, Math.min(100, (Math.min(selected.duration_s, musicSource.duration_s) / Math.max(0.01, musicSource.duration_s)) * 100))}%` }}><span className="absolute left-1 top-1 rounded bg-[#100d1c]/85 px-1.5 py-0.5 text-[9px] font-semibold text-violet-100">CLIP LENGTH</span></div>}
                      {!musicSuggestion && <div className="absolute inset-0 grid place-items-center px-3 text-center text-[10px] text-ink-400">{musicAnalyzing ? 'Analyzing music energy and rhythm…' : musicSuggestionError ? <span>{musicSuggestionError}</span> : 'Waiting for soundtrack analysis…'}</div>}
                    </div>
                    {musicSuggestionError && <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-[11px] text-amber-100"><span>Smart timeline could not load. Manual range and export remain available.</span><button type="button" onClick={() => setMusicRetryKey((key) => key + 1)} className="shrink-0 font-semibold text-violet-200 hover:text-white">Retry analysis</button></div>}
                    <label className="mt-3 block text-xs text-ink-400">{musicAutoPick ? 'Smart-picked segment' : 'Slide to choose the music start'} · {formatDuration(musicAutoPick ? (musicSuggestion?.start_s ?? musicStart) : musicStart)}
                      <input aria-label="Soundtrack segment start" type="range" min="0" max={Math.max(0, musicSource.duration_s - selected.duration_s)} step="0.25" disabled={musicAutoPick || !musicEnabled} value={Math.min(musicStart, Math.max(0, musicSource.duration_s - selected.duration_s))} onChange={(event) => setMusicStart(Number(event.target.value))} className="mt-2 w-full accent-violet-500 disabled:opacity-40" />
                    </label>
                    {musicSuggestion && musicSource.duration_s < selected.duration_s && <p className="mt-2 text-[11px] text-amber-300">Music is shorter than this clip, so it will end at {formatDuration(musicSource.duration_s)}.</p>}
                    <p className="mt-2 text-[11px] leading-relaxed text-ink-500">Smart pick ranks clip-length passages by energy and rhythmic changes. Manual range keeps your chosen start and automatically sets the end to match this clip. Music fades in and out and mixes with the source audio.</p>
                  </>}
                  {musicEnabled && !musicSource && <p className="mt-2 text-[11px] text-amber-300">Import a music track above before exporting.</p>}
                </details>
                <div className="border-t border-ink-800 pt-6">
                  <label className="mb-4 flex cursor-pointer items-center gap-2 text-xs text-ink-400">
                    <input type="checkbox" checked={writeSrt} onChange={(event) => setWriteSrt(event.target.checked)} className="accent-sodium-500" />
                    Also save an .SRT caption file beside the video
                  </label>
                  <button
                    onClick={() => exportClip(selected)}
                    disabled={exporting.has(selected.id) || (musicEnabled && !musicSourceId)}
                    className="btn btn-primary w-full"
                    aria-live="polite"
                  >
                    {exporting.has(selected.id) ? <span className="inline-flex items-center justify-center gap-2"><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />Rendering clip… this can take a minute</span> : 'Export this clip'}
                  </button>
                  {exportNotice?.clipId === selected.id && <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${exportNotice.url ? 'border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-100' : 'border-rose-300/20 bg-rose-300/[0.06] text-rose-100'}`} role="status">{exportNotice.message}{exportNotice.url && <a className="ml-2 font-semibold underline underline-offset-2" href={exportNotice.url} download>Download clip</a>}</div>}
                  {musicEnabled && !musicSourceId && <p className="mt-2 text-xs text-amber-300">Import the replacement soundtrack before exporting.</p>}

                  {selected.exports.length > 0 && (
                    <>
                    <ul className="mt-4 space-y-2">
                      {selected.exports.map((record) => (
                        <li
                          key={record.id}
                          className="flex items-center justify-between gap-3 text-xs"
                        >
                          <a
                            href={record.download_url}
                            download
                            className="truncate text-sodium-500 underline underline-offset-4"
                          >
                            {record.ratio} · {record.style}
                          </a>
                          <span className="numeric shrink-0 text-ink-600">
                            {formatBytes(record.size_bytes)}
                          </span>
                          <button type="button" className="text-rose-300 hover:text-rose-200 disabled:opacity-50" disabled={deletingMedia.has(record.id)} onClick={() => void deleteExportFile(selected, record.id)} aria-label={`Delete ${record.ratio} ${record.style} export from this computer`}>{deletingMedia.has(record.id) ? 'Deleting…' : 'Delete file'}</button>
                        </li>
                      ))}
                    </ul>
                    <button
                      disabled={generatingMetadata}
                      onClick={async () => {
                        setGeneratingMetadata(true)
                        try {
                          await api.generateClipMetadata(selected.id)
                          navigate(`/publishing?clip_id=${selected.id}`)
                        } catch (err) {
                          setError(err as Error)
                        } finally {
                          setGeneratingMetadata(false)
                        }
                      }}
                      className="btn btn-secondary mt-4 w-full"
                    >
                      {generatingMetadata ? 'Generating…' : 'Generate publishing metadata'}
                    </button>
                    </>
                  )}
                </div>

                <details open={openOptions.has('presets')} onToggle={(event) => toggleOption('presets', event.currentTarget.open)} className="option-group rounded-lg border border-violet-400/20 bg-violet-500/[0.04] p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-violet-200">
                    Reusable presets <span className="ml-2 text-xs font-normal text-ink-500">{presets.length} saved</span>
                  </summary>
                  <p className="mt-2 text-xs text-ink-500">Pick a preset to apply it to this clip. Use the button to copy it to every clip in this video.</p>
                  <select aria-label="Apply a saved video preset" value={presetChoice} onChange={(event) => { setPresetChoice(event.target.value); void applyPreset(event.target.value) }} className="field mt-3 text-sm">
                    <option value="">Choose a preset to apply…</option>
                    {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                  </select>
                  {presetChoice && <button type="button" onClick={() => void applyPreset(presetChoice, true)} className="btn btn-ghost mt-2 w-full">Apply to every clip in this video</button>}
                  {!showPresetSave ? (
                    <button type="button" onClick={() => setShowPresetSave(true)} className="btn btn-secondary mt-3 w-full">Save these options as a preset</button>
                  ) : (
                    <div className="mt-3 rounded-md border border-ink-800 p-3">
                      <p className="text-sm text-ink-200">Save all selected video options as a reusable preset?</p>
                      <input value={presetName} onChange={(event) => setPresetName(event.target.value)} maxLength={48} placeholder="Preset name" className="field mt-2 text-sm" />
                      <div className="mt-2 flex gap-2">
                        <button type="button" disabled={!presetName.trim()} onClick={() => void savePreset()} className="btn btn-primary flex-1 disabled:opacity-40">Yes, save preset</button>
                        <button type="button" onClick={() => { setShowPresetSave(false); setPresetName('') }} className="btn btn-ghost">Not now</button>
                      </div>
                    </div>
                  )}
                </details>

                <details open={openOptions.has('subtitle-look')} onToggle={(event) => toggleOption('subtitle-look', event.currentTarget.open)} className="option-group rounded-lg border border-ink-800 p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-ink-200">Subtitle look · {activeStyle?.label ?? 'Choose style'}</summary>
                  <select aria-label="Subtitle animation style" value={selected.caption_style} onChange={(event) => void setStyle(selected, event.target.value)} className="field mt-3 text-sm">
                    {styles.map((style) => <option key={style.key} value={style.key}>{style.label}</option>)}
                  </select>
                  <p className="mt-2 text-xs text-ink-500">{activeStyle?.description}</p>
                </details>

                <details open={openOptions.has('subtitle-position')} onToggle={(event) => toggleOption('subtitle-position', event.currentTarget.open)} className="option-group rounded-lg border border-ink-800 p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-ink-200">Subtitle size & position · {selected.caption_scale}% · {selected.caption_position.replace('_', ' ')}</summary>
                  <div className="mt-3 flex items-center gap-3">
                    <input aria-label="Subtitle scale percent" type="range" min="25" max="110" step="1" value={selected.caption_scale} onChange={(event) => void api.patchCaptions(selected.id, { caption_scale: Number(event.target.value) }).then(patchClip).catch((err) => setError(err as Error))} className="w-full accent-violet-500" />
                    <span className="numeric w-12 text-right text-sm text-violet-300">{selected.caption_scale}%</span>
                  </div>
                  <p className="mt-2 text-xs text-ink-500">Exact percentage of the caption style’s base size.</p>
                  <p className="mt-4 text-xs text-ink-400">Choose subtitle position on the frame</p>
                  <div className="mx-auto mt-2 grid max-w-52 grid-cols-3 gap-2">
                    {CAPTION_POSITIONS.map((position) => (
                      <button key={position.key} type="button" title={position.label} aria-label={position.label} aria-pressed={selected.caption_position === position.key} onClick={() => { const [caption_x, caption_y] = POSITION_COORDINATES[position.key]; void api.patchCaptions(selected.id, { caption_position: position.key, caption_x, caption_y }).then(patchClip).catch((err) => setError(err as Error)) }} className={'aspect-square rounded-lg border text-lg transition ' + (selected.caption_position === position.key ? 'border-violet-400 bg-violet-500/15 text-violet-200' : 'border-ink-800 text-ink-500 hover:border-ink-600 hover:text-ink-200')}>{position.glyph}</button>
                    ))}
                  </div>
                  <label className="mt-4 block text-xs text-ink-400">Horizontal position · {selected.caption_x}%<input aria-label="Subtitle horizontal position" type="range" min="5" max="95" value={selected.caption_x} onChange={(event) => { const value = Number(event.target.value); setClips((current) => current.map((clip) => clip.id === selected.id ? { ...clip, caption_x: value } : clip)) }} onPointerUp={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} onKeyUp={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} onBlur={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} className="mt-2 w-full accent-violet-500" /></label>
                  <label className="mt-3 block text-xs text-ink-400">Vertical position · {selected.caption_y}%<input aria-label="Subtitle vertical position" type="range" min="5" max="95" value={selected.caption_y} onChange={(event) => { const value = Number(event.target.value); setClips((current) => current.map((clip) => clip.id === selected.id ? { ...clip, caption_y: value } : clip)) }} onPointerUp={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} onKeyUp={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} onBlur={() => void saveCaptionPosition(selected.id, { caption_x: selected.caption_x, caption_y: selected.caption_y })} className="mt-2 w-full accent-violet-500" /></label>
                </details>

                <details open={openOptions.has('ratio')} onToggle={(event) => toggleOption('ratio', event.currentTarget.open)} className="option-group rounded-lg border border-ink-800 p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-ink-200">Aspect ratio · {selected.ratio}</summary>
                  <div className="mt-3 flex gap-2">
                    {RATIOS.map((ratio) => (
                      <button
                        key={ratio}
                        onClick={() => setRatio(selected, ratio)}
                        className={[
                          'numeric btn',
                          ratio === selected.ratio ? 'btn-primary' : 'btn-ghost',
                        ].join(' ')}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </details>

                <details open={openOptions.has('framing')} onToggle={(event) => toggleOption('framing', event.currentTarget.open)} className="option-group rounded-lg border border-ink-800 p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-ink-200">Video framing · {FRAME_MODES.find((mode) => mode.key === selected.frame_mode)?.label}</summary>
                  <div className="mt-3 space-y-2">
                    {FRAME_MODES.map((mode) => (
                      <button key={mode.key} onClick={() => void api.patchCaptions(selected.id, { frame_mode: mode.key }).then(patchClip).catch((err) => setError(err as Error))} className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${selected.frame_mode === mode.key ? 'border-violet-400 bg-violet-500/15 text-ink-100' : 'border-ink-800 text-ink-300 hover:border-violet-400/50'}`} aria-pressed={selected.frame_mode === mode.key}>
                        <span className="block text-sm">{mode.label}</span><span className="mt-1 block text-xs text-ink-500">{mode.hint}</span>
                      </button>
                    ))}
                  </div>
                  {selected.frame_mode === 'gameplay' && <p className="mt-2 text-xs text-amber-200">Best with a stream recording where the streamer appears clearly in the tracked crop.</p>}
                  {selected.frame_mode === 'gameplay' && (
                    <div className="mt-4 space-y-4">
                      <div className="rounded-xl border border-violet-400/20 bg-violet-500/[0.05] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div><p className="text-sm font-semibold text-violet-100">Upper video · Face / streamer</p><p className="mt-1 text-[11px] text-ink-500">Move the upper panel freely — slide down to overlap the gameplay panel.</p></div>
                          <button type="button" onClick={() => { void saveFrameTransform(selected.id, { face_scale: 100, face_x: 0, face_y: 0 }) ; setClips((current) => current.map((c) => c.id === selected.id ? { ...c, face_scale: 100, face_x: 0, face_y: 0 } : c)) }} className="btn btn-quiet shrink-0 text-xs">Reset</button>
                        </div>
                        <label className="mt-4 block text-xs text-ink-300">Scale · <span className="text-violet-200">{selected.face_scale}%</span><input aria-label="Upper video scale" type="range" min="10" max="400" step="5" value={selected.face_scale} onChange={(event) => { const value=Number(event.target.value); setClips((current)=>current.map((c)=>c.id===selected.id?{...c,face_scale:value}:c)) }} onPointerUp={(event)=>void saveFrameTransform(selected.id,{face_scale:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{face_scale:Number(event.currentTarget.value)})} className="mt-2 w-full accent-violet-500" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>10%</span><span>100%</span><span>200%</span><span>400%</span></span></label>
                        <label className="mt-3 block text-xs text-ink-300">Position X · <span className="text-violet-200">{selected.face_x}%</span><input aria-label="Upper video horizontal position" type="range" min="-200" max="200" step="1" value={selected.face_x} onChange={(event)=>{const value=Number(event.target.value);setClips((current)=>current.map((c)=>c.id===selected.id?{...c,face_x:value}:c))}} onPointerUp={(event)=>void saveFrameTransform(selected.id,{face_x:Number(event.currentTarget.value)})} onPointerCancel={(event)=>void saveFrameTransform(selected.id,{face_x:Number(event.currentTarget.value)})} onBlur={(event)=>void saveFrameTransform(selected.id,{face_x:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{face_x:Number(event.currentTarget.value)})} className="mt-2 w-full accent-violet-500" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>Left -200%</span><span>Center 0%</span><span>Right +200%</span></span></label>
                        <label className="mt-3 block text-xs text-ink-300">Position Y · <span className="text-violet-200">{selected.face_y}%</span><input aria-label="Upper video vertical position" type="range" min="-200" max="200" step="1" value={selected.face_y} onChange={(event)=>{const value=Number(event.target.value);setClips((current)=>current.map((c)=>c.id===selected.id?{...c,face_y:value}:c))}} onPointerUp={(event)=>void saveFrameTransform(selected.id,{face_y:Number(event.currentTarget.value)})} onPointerCancel={(event)=>void saveFrameTransform(selected.id,{face_y:Number(event.currentTarget.value)})} onBlur={(event)=>void saveFrameTransform(selected.id,{face_y:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{face_y:Number(event.currentTarget.value)})} className="mt-2 w-full accent-violet-500" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>Up -200%</span><span>Center 0%</span><span>Down +200%</span></span></label>
                      </div>
                      <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/[0.04] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div><p className="text-sm font-semibold text-cyan-100">Lower video · Gameplay</p><p className="mt-1 text-[11px] text-ink-500">Move the lower panel freely — slide up to overlap the face panel.</p></div>
                          <button type="button" onClick={() => { void saveFrameTransform(selected.id, { game_scale: 100, game_x: 0, game_y: 0 }); setClips((current) => current.map((c) => c.id === selected.id ? { ...c, game_scale: 100, game_x: 0, game_y: 0 } : c)) }} className="btn btn-quiet shrink-0 text-xs">Reset</button>
                        </div>
                        <label className="mt-4 block text-xs text-ink-300">Scale · <span className="text-cyan-200">{selected.game_scale}%</span><input aria-label="Lower video scale" type="range" min="10" max="400" step="5" value={selected.game_scale} onChange={(event)=>{const value=Number(event.target.value);setClips((current)=>current.map((c)=>c.id===selected.id?{...c,game_scale:value}:c))}} onPointerUp={(event)=>void saveFrameTransform(selected.id,{game_scale:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{game_scale:Number(event.currentTarget.value)})} className="mt-2 w-full accent-cyan-400" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>10%</span><span>100%</span><span>200%</span><span>400%</span></span></label>
                        <label className="mt-3 block text-xs text-ink-300">Position X · <span className="text-cyan-200">{selected.game_x}%</span><input aria-label="Lower video horizontal position" type="range" min="-200" max="200" step="1" value={selected.game_x} onChange={(event)=>{const value=Number(event.target.value);setClips((current)=>current.map((c)=>c.id===selected.id?{...c,game_x:value}:c))}} onPointerUp={(event)=>void saveFrameTransform(selected.id,{game_x:Number(event.currentTarget.value)})} onPointerCancel={(event)=>void saveFrameTransform(selected.id,{game_x:Number(event.currentTarget.value)})} onBlur={(event)=>void saveFrameTransform(selected.id,{game_x:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{game_x:Number(event.currentTarget.value)})} className="mt-2 w-full accent-cyan-400" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>Left -200%</span><span>Center 0%</span><span>Right +200%</span></span></label>
                        <label className="mt-3 block text-xs text-ink-300">Position Y · <span className="text-cyan-200">{selected.game_y}%</span><input aria-label="Lower video vertical position" type="range" min="-200" max="200" step="1" value={selected.game_y} onChange={(event)=>{const value=Number(event.target.value);setClips((current)=>current.map((c)=>c.id===selected.id?{...c,game_y:value}:c))}} onPointerUp={(event)=>void saveFrameTransform(selected.id,{game_y:Number(event.currentTarget.value)})} onPointerCancel={(event)=>void saveFrameTransform(selected.id,{game_y:Number(event.currentTarget.value)})} onBlur={(event)=>void saveFrameTransform(selected.id,{game_y:Number(event.currentTarget.value)})} onKeyUp={(event)=>void saveFrameTransform(selected.id,{game_y:Number(event.currentTarget.value)})} className="mt-2 w-full accent-cyan-400" /><span className="mt-1 flex justify-between text-[10px] text-ink-500"><span>Up -200%</span><span>Center 0%</span><span>Down +200%</span></span></label>
                      </div>
                    </div>
                  )}
                  {selected.frame_mode === 'podcast_split' && <p className="mt-2 text-xs text-cyan-200">Portrait videos stack two speaker panels; landscape videos place them side by side. Export tracks the two most prominent faces.</p>}
                  {selected.frame_mode !== 'crop' && selected.frame_mode !== 'gameplay' && <label className="mt-4 block text-xs text-ink-400">Video scale · {selected.frame_scale}%<input aria-label="Video scale percent" type="range" min="50" max="400" step="5" value={selected.frame_scale} onChange={(event) => { const value = Number(event.target.value); setClips((current) => current.map((clip) => clip.id === selected.id ? { ...clip, frame_scale: value } : clip)) }} onPointerUp={(event) => void saveFrameScale(selected.id, Number(event.currentTarget.value))} onKeyUp={(event) => void saveFrameScale(selected.id, Number(event.currentTarget.value))} onBlur={(event) => void saveFrameScale(selected.id, Number(event.currentTarget.value))} className="mt-2 w-full accent-violet-500" /><span className="mt-1 flex justify-between text-[11px] text-ink-500"><span>50%</span><span>100%</span><span>200%</span><span>400%</span></span></label>}
                  {selected.frame_mode === 'solid_background' && <label className="mt-3 block text-xs text-ink-400">Background color<input aria-label="Video background color" type="color" value={selected.frame_background} onChange={(event) => void api.patchCaptions(selected.id, { frame_background: event.target.value }).then(patchClip).catch((err) => setError(err as Error))} className="mt-2 h-10 w-full cursor-pointer rounded border border-ink-700 bg-transparent" /></label>}
                </details>

                <details open={openOptions.has('video-look')} onToggle={(event) => toggleOption('video-look', event.currentTarget.open)} className="option-group rounded-lg border border-violet-400/20 bg-violet-500/[0.035] p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-violet-100">Video look · {VIDEO_LOOKS.find((look) => look.key === selected.video_filter)?.label ?? 'Original'}</summary>
                  <p className="mt-1 text-[10px] text-ink-500">Preview updates now; export again to apply the grade to your video.</p>
                  <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-3">
                    {VIDEO_LOOKS.map((look) => <button key={look.key} title={look.note} type="button" aria-pressed={selected.video_filter === look.key} onClick={() => void setVideoLook(selected, look.key)} className={`min-h-9 rounded-md border px-2 py-1.5 text-left text-[11px] leading-tight transition ${selected.video_filter === look.key ? 'border-violet-400 bg-violet-500/15 text-violet-100 shadow-[0_0_12px_rgba(139,92,246,.14)]' : 'border-ink-800 bg-ink-950/40 text-ink-300 hover:border-violet-400/50'}`}><span className="flex items-center justify-between gap-1"><span className="truncate">{look.label}</span>{selected.video_filter === look.key && <span aria-hidden className="text-violet-300">✓</span>}</span></button>)}
                  </div>
                </details>

                <details open={openOptions.has('branding')} onToggle={(event) => toggleOption('branding', event.currentTarget.open)} className="option-group rounded-lg border border-ink-800 p-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-ink-200">Channel branding · {selected.channel_name || 'Off'}</summary>
                  <label className="mt-3 block text-xs text-ink-400">Channel name overlay<input maxLength={64} value={selected.channel_name} onChange={(event) => void api.patchCaptions(selected.id, { channel_name: event.target.value }).then(patchClip).catch((err) => setError(err as Error))} placeholder="Your channel name" className="field mt-1 text-sm" /></label>
                  <label className="mt-3 block text-xs text-ink-400">Channel name position<select value={selected.channel_position} onChange={(event) => void api.patchCaptions(selected.id, { channel_position: event.target.value as Clip['channel_position'] }).then(patchClip).catch((err) => setError(err as Error))} className="field mt-1 text-sm"><option value="top_left">Top left</option><option value="top_center">Top center</option><option value="top_right">Top right</option></select></label>
                </details>


            </>}
          </aside>
        </div>
        </>
      )}
    </div>
  )
}

function ClipRow({
  clip,
  index,
  selected,
  onSelect,
  onKeep,
  onDiscard,
}: {
  clip: Clip
  index: number
  selected: boolean
  onSelect: () => void
  onKeep: () => void
  onDiscard: () => void
}) {
  return (
    <div
      className={[
        'rise group grid cursor-pointer grid-cols-[2.25rem_1fr] gap-x-3 border-b border-ink-850 py-3 pl-2 transition-colors duration-200',
        selected ? 'bg-ink-850/70' : 'hover:bg-ink-850/35',
        clip.status === 'discarded' ? 'opacity-40' : '',
      ].join(' ')}
      style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSelect()
      }}
    >
      {/* The score is the thing you scan by, so it gets the display face. */}
      <span
        className={[
          'numeric self-start font-display text-2xl leading-none',
          clip.score >= 85 ? 'text-sodium-500' : selected ? 'text-ink-200' : 'text-ink-500',
        ].join(' ')}
      >
        {clip.score}
      </span>

      <div className="min-w-0">
        <p className="truncate text-[0.9375rem] leading-snug text-ink-100">
          {clip.title || 'Untitled clip'}
        </p>
        <div className="mt-1 flex items-baseline gap-3">
          <span className="numeric text-xs text-ink-500">{formatDuration(clip.duration_s)}</span>
          {clip.user_trimmed && <span className="text-xs text-ink-600">trimmed</span>}
          {clip.exports.length > 0 && (
            <span className="text-xs text-signal-good">exported</span>
          )}

          {/* Secondary actions appear on hover or when the row is current —
              progressive disclosure keeps the scan column clean. */}
          <span
            className={[
              'ml-auto flex gap-3 pr-2 transition-opacity duration-200',
              selected ? 'opacity-100' : 'opacity-65 group-hover:opacity-100',
            ].join(' ')}
          >
            <button
              onClick={(e) => {
                e.stopPropagation()
                onKeep()
              }}
              className={`text-xs ${clip.status === 'kept' ? 'text-signal-good' : 'text-ink-400 hover:text-ink-100'}`}
            >
              {clip.status === 'kept' ? 'kept' : 'keep'}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                onDiscard()
              }}
              className="text-xs text-ink-400 hover:text-signal-bad"
            >
              {clip.status === 'discarded' ? 'undo' : 'drop'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}

type ManualClipFormProps = {
  duration: number
  start: string
  end: string
  title: string
  creating: boolean
  error: Error | null
  onStartChange: (value: string) => void
  onEndChange: (value: string) => void
  onTitleChange: (value: string) => void
  onDismissError: () => void
  onCreate: () => void
}

function ManualClipForm({
  duration,
  start,
  end,
  title,
  creating,
  error,
  onStartChange,
  onEndChange,
  onTitleChange,
  onDismissError,
  onCreate,
}: ManualClipFormProps) {
  return (
    <form
      className="max-w-2xl space-y-4 rounded-2xl border border-violet-400/15 bg-[#111114] p-5"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate()
      }}
    >
      <div>
        <h3 className="text-sm font-semibold text-ink-100">Create a manual clip</h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          Choose a time range with speech. The editor loads transcript captions automatically.
        </p>
      </div>
      <label className="block text-xs text-ink-400">
        Clip title
        <input
          className="input mt-2 w-full"
          value={title}
          maxLength={120}
          onChange={(event) => onTitleChange(event.target.value)}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs text-ink-400">
          Start (seconds)
          <input
            className="input mt-2 w-full"
            type="number"
            min="0"
            max={duration}
            step="0.1"
            value={start}
            onChange={(event) => onStartChange(event.target.value)}
            required
          />
        </label>
        <label className="block text-xs text-ink-400">
          End (seconds)
          <input
            className="input mt-2 w-full"
            type="number"
            min="0.1"
            max={duration}
            step="0.1"
            value={end}
            onChange={(event) => onEndChange(event.target.value)}
            required
          />
        </label>
      </div>
      {error && <ErrorNote error={error} onDismiss={onDismissError} />}
      <button
        className="btn btn-primary"
        type="submit"
        disabled={creating || duration <= 0}
      >
        {creating ? 'Creating clip…' : 'Create clip and open editor'}
      </button>
      {duration > 0 && (
        <p className="text-[11px] text-ink-500">
          Source duration: {formatDuration(duration)}. You can fine-tune the cut in the editor.
        </p>
      )}
    </form>
  )
}

function EmptyState(props: ManualClipFormProps) {
  return (
    <div className="max-w-2xl space-y-4 pt-20">
      <h2 className="font-display text-3xl text-ink-200">No AI highlights came back.</h2>
      <p className="text-sm leading-relaxed text-ink-400">
        The model may not have found a self-contained highlight. You can still select your own range and edit it.
      </p>
      <ManualClipForm {...props} />
    </div>
  )
}

function auditCaptionTiming(words: Word[], clipStart: number, clipEnd: number): string[] {
  const issues: string[] = []
  let previousStart = -Infinity
  words.forEach((word, index) => {
    if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end <= word.start) {
      issues.push(`Word ${index + 1} has an invalid audio timestamp.`)
    } else if (word.start < clipStart - 0.15 || word.end > clipEnd + 0.15) {
      issues.push(`Word ${index + 1} falls outside the selected clip.`)
    } else if (word.start < previousStart) {
      issues.push(`Word ${index + 1} is out of audio order.`)
    }
    previousStart = word.start
  })
  return issues
}
