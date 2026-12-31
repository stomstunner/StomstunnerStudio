import { useCallback, useEffect, useRef, useState } from 'react'

import { formatTimecode, type CaptionStyle, type CropPath, type Word } from '../api'

const VOLUME_KEY = 'stomstunnerstudio.volume'
const LEGACY_VOLUME_KEY = 'autoclip.volume'

/** Output shapes, matching the export ratio options. */
const ASPECTS: Record<string, [number, number]> = {
  '9:16': [9, 16],
  '1:1': [1, 1],
  '16:9': [16, 9],
}

/** Tallest the preview may be, so the transport row stays on screen. */
const MAX_HEIGHT_VH = 62

function readStoredVolume(): number {
  const stored = Number(window.localStorage.getItem(VOLUME_KEY) ?? window.localStorage.getItem(LEGACY_VOLUME_KEY))
  return Number.isFinite(stored) && stored > 0 && stored <= 1 ? stored : 1
}

/**
 * 9:16 preview of one clip, with a CSS approximation of the burned captions.
 *
 * The approximation is deliberate: rendering the real ASS would mean shipping a
 * subtitle engine to the browser. What matters at review time is timing, word
 * grouping, and whether the style reads at all â€” the final look comes from
 * libass at export.
 */
export function ClipPlayer({
  src,
  startS,
  endS,
  words,
  style,
  ratio,
  frameMode = 'crop',
  captionScale = 60,
  captionPosition = 'bottom',
  captionX = 50,
  captionY = 88,
  frameScale = 85,
  faceScale = 100,
  faceX = 0,
  faceY = 0,
  gameScale = 100,
  gameX = 0,
  gameY = 0,
  frameBackground = '#000000',
  videoFilter = 'original',
  channelName = '',
  channelPosition = 'top_center',
  cropPath,
  hasAudio = true,
}: {
  src: string
  startS: number
  endS: number
  words: Word[]
  style: CaptionStyle | undefined
  ratio: string
  frameMode?: 'crop' | 'fit' | 'blur_background' | 'solid_background' | 'gameplay' | 'podcast_split'
  captionScale?: number
  captionPosition?: 'top_left' | 'top_center' | 'top_right' | 'center_left' | 'center' | 'center_right' | 'bottom_left' | 'bottom_center' | 'bottom_right' | 'top' | 'bottom'
  captionX?: number
  captionY?: number
  frameScale?: number
  faceScale?: number
  faceX?: number
  faceY?: number
  gameScale?: number
  gameX?: number
  gameY?: number
  frameBackground?: string
  videoFilter?: string
  channelName?: string
  channelPosition?: 'top_left' | 'top_center' | 'top_right'
  cropPath?: CropPath | null
  hasAudio?: boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const blurVideo = useRef<HTMLVideoElement>(null)
  const secondaryVideo = useRef<HTMLVideoElement>(null)
  const previewFrame = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(startS)
  const [volume, setVolume] = useState(readStoredVolume)
  const [muted, setMuted] = useState(false)
  const [nativeControls, setNativeControls] = useState(false)
  const [audioCheck, setAudioCheck] = useState<AudioCheck | null>(null)
  const [checking, setChecking] = useState(false)

  const toggleFullscreen = async () => {
    const frame = previewFrame.current
    if (!frame) return
    try {
      if (document.fullscreenElement === frame) await document.exitFullscreen()
      else await frame.requestFullscreen()
    } catch {
      // Fullscreen can be unavailable when the browser blocks the request.
    }
  }

  const togglePictureInPicture = async () => {
    const element = video.current
    if (!element || !document.pictureInPictureEnabled) return
    try {
      if (document.pictureInPictureElement === element) await document.exitPictureInPicture()
      else await element.requestPictureInPicture()
    } catch {
      // Picture-in-picture is browser-controlled and may be unavailable.
    }
  }

  const runAudioCheck = async () => {
    const element = video.current
    if (!element) return
    setChecking(true)
    setAudioCheck(null)
    try {
      setAudioCheck(await measureOutputLevel(element, hasAudio))
    } catch (error) {
      setAudioCheck({ ok: false, peakDb: null, detail: String(error) })
    } finally {
      setChecking(false)
      setPlaying(!element.paused)
    }
  }

  // Kept in sync imperatively: volume and muted are element properties, not
  // attributes, so React won't apply them from JSX on later renders.
  useEffect(() => {
    const element = video.current
    if (!element) return
    element.volume = volume
    element.muted = muted
    window.localStorage.setItem(VOLUME_KEY, String(volume))
  }, [volume, muted])

  // Re-seek whenever the clip or its trim changes, so the preview always starts
  // where the export will.
  useEffect(() => {
    const element = video.current
    if (!element) return
    element.currentTime = startS
    if (blurVideo.current) {
      blurVideo.current.currentTime = startS
      blurVideo.current.pause()
    }
    if (secondaryVideo.current) {
      secondaryVideo.current.currentTime = startS
      secondaryVideo.current.pause()
    }
    setTime(startS)
    setPlaying(false)
    element.pause()
  }, [src, startS])

  const onTimeUpdate = useCallback(() => {
    const element = video.current
    if (!element) return
    if (element.currentTime >= endS) {
      element.pause()
      blurVideo.current?.pause()
      element.currentTime = startS
      setPlaying(false)
      setTime(startS)
      return
    }
    if (blurVideo.current && Math.abs(blurVideo.current.currentTime - element.currentTime) > 0.08) {
      blurVideo.current.currentTime = element.currentTime
    }
    if (secondaryVideo.current && Math.abs(secondaryVideo.current.currentTime - element.currentTime) > 0.08) {
      secondaryVideo.current.currentTime = element.currentTime
    }
    setTime(element.currentTime)
  }, [endS, startS])

  const toggle = () => {
    const element = video.current
    if (!element) return
    if (element.paused) {
      if (element.currentTime < startS || element.currentTime >= endS) {
        element.currentTime = startS
      }
      void element.play()
      if (frameMode === 'blur_background') void blurVideo.current?.play()
      if (frameMode === 'gameplay' || frameMode === 'podcast_split') void secondaryVideo.current?.play()
      setPlaying(true)
    } else {
      element.pause()
      blurVideo.current?.pause()
      secondaryVideo.current?.pause()
      setPlaying(false)
    }
  }

  const elapsed = Math.max(0, time - startS)
  const duration = Math.max(0.01, endS - startS)

  const cropStyle = cropWindowStyle(cropPath, elapsed)
  const [aspectW, aspectH] = ASPECTS[ratio] ?? ASPECTS['9:16']
  // Height alone can't bound the box: with width:100% and an aspect-ratio, a
  // max-height clamp shortens the element without narrowing it, so the rendered
  // shape stops matching the ratio â€” a 9:16 preview ends up looking square.
  // Deriving a matching max-width makes the box shrink along both axes instead.
  const maxWidth = `${((MAX_HEIGHT_VH * aspectW) / aspectH).toFixed(3)}vh`
  const fullscreenWidth = `min(100vw, ${((100 * aspectW) / aspectH).toFixed(4)}vh)`
  const lookFilter: Record<string, string> = {
    original: 'none', gaming_pop: 'contrast(1.12) saturate(1.32)', cinematic: 'contrast(1.12) saturate(.88) brightness(.98)',
    romantic_warm: 'sepia(.16) saturate(1.08) contrast(1.03)', crisp_hd: 'contrast(1.06) saturate(1.04)',
    pro_clean: 'contrast(1.035) saturate(.98) brightness(1.005)', neon: 'hue-rotate(12deg) contrast(1.12) saturate(1.35)',
    vintage_film: 'sepia(.22) contrast(.94) saturate(.78) brightness(1.025)',     moody: 'hue-rotate(-14deg) contrast(1.22) saturate(.82) brightness(.94)',
    golden_hour: 'sepia(.26) saturate(1.18) brightness(1.05) contrast(1.06)', mono_drama: 'grayscale(1) contrast(1.12)',
    blue_steel: 'hue-rotate(-8deg) contrast(1.1) saturate(1.08)',     crimson_arena: 'hue-rotate(7deg) contrast(1.24) saturate(1.28) sepia(.08)',
    teal_orange: 'sepia(.16) hue-rotate(-10deg) contrast(1.16) saturate(1.22)',
    night_ops: 'hue-rotate(-16deg) brightness(1.08) contrast(1.22) saturate(1.16)',
    esports_hdr: 'contrast(1.28) saturate(1.38) brightness(1.012)',
    high_voltage: 'hue-rotate(22deg) contrast(1.24) saturate(1.42)',
  }

  return (
    <div ref={previewFrame} className="clip-player-shell mx-auto flex w-full flex-col items-stretch" style={{ maxWidth, ['--fullscreen-frame-width' as string]: fullscreenWidth } as React.CSSProperties}>
      <div
        className="clip-preview-frame relative w-full overflow-hidden"
        style={{
          aspectRatio: `${aspectW} / ${aspectH}`,
          containerType: 'size',
          backgroundColor: frameMode === 'solid_background' ? frameBackground : '#000000',
        }}
        onClick={toggle}
        role="group"
        aria-label="Video preview"
      >
        <div className="absolute right-2 top-2 z-30 flex gap-1.5">
          <button type="button" title="Open small player" aria-label="Open small player" onClick={(event) => { event.stopPropagation(); void togglePictureInPicture() }} disabled={!document.pictureInPictureEnabled} className="rounded-lg border border-white/20 bg-black/65 px-2.5 py-1.5 text-xs text-white shadow-lg backdrop-blur hover:border-violet-300 disabled:cursor-not-allowed disabled:opacity-40">Mini</button>
          <button type="button" title="Toggle full screen" aria-label="Toggle video full screen" onClick={(event) => { event.stopPropagation(); void toggleFullscreen() }} className="rounded-lg border border-white/20 bg-black/65 px-2.5 py-1.5 text-sm text-white shadow-lg backdrop-blur hover:border-violet-300">⛶</button>
        </div>
        {frameMode === 'blur_background' && (
          <video
            ref={blurVideo}
            src={src}
            muted
            aria-hidden
            className="absolute inset-0 size-full scale-110 object-cover opacity-70 blur-2xl"
            preload="auto"
            playsInline
          />
        )}
        {frameMode === 'gameplay' ? (
          <>
            {/* Upper panel: face / streamer — freely positioned, overlaps lower when faceY > 0 */}
            <div
              className="absolute overflow-hidden bg-black"
              style={{
                width: '100%',
                height: '40%',
                left: `${faceX * 0.5}%`,
                top: `${faceY * 0.5}%`,
                zIndex: 20,
              }}
            >
              <video
                ref={video}
                src={src}
                className="absolute inset-0 size-full object-cover"
                style={{
                  transform: `scale(${faceScale / 100})`,
                  transformOrigin: 'center',
                  filter: lookFilter[videoFilter] ?? 'none',
                }}
                onTimeUpdate={onTimeUpdate}
                preload="auto"
                playsInline
                controls={nativeControls}
              />
            </div>
            {/* Lower panel: gameplay — freely positioned, overlaps upper when gameY < 0 */}
            <div
              className="absolute overflow-hidden bg-black"
              style={{
                width: '100%',
                height: '60%',
                left: `${gameX * 0.5}%`,
                top: `calc(40% + ${gameY * 0.5}%)`,
                zIndex: 10,
              }}
            >
              <video
                ref={secondaryVideo}
                src={src}
                muted
                aria-hidden
                className="absolute inset-0 size-full object-contain"
                style={{
                  transform: `scale(${gameScale / 100})`,
                  transformOrigin: 'center',
                  filter: lookFilter[videoFilter] ?? 'none',
                }}
                preload="auto"
                playsInline
              />
            </div>
          </>
        ) : frameMode === 'podcast_split' ? (
          <div className={`absolute inset-0 z-10 flex ${aspectH >= aspectW ? 'flex-col' : 'flex-row'}`}>
            <video ref={video} src={src} className="size-full min-h-0 min-w-0 flex-1 object-cover" style={{ objectPosition: '28% center', filter: lookFilter[videoFilter] ?? 'none' }} onTimeUpdate={onTimeUpdate} preload="auto" playsInline controls={nativeControls} />
            <video ref={secondaryVideo} src={src} muted aria-hidden className="size-full min-h-0 min-w-0 flex-1 border-t-2 border-violet-400 object-cover" style={{ objectPosition: '72% center', filter: lookFilter[videoFilter] ?? 'none' }} preload="auto" playsInline />
            <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/65 px-2 py-1 text-[10px] text-white">Export tracks both speakers</span>
          </div>
        ) : (
          <video
            ref={video}
            src={src}
            className={frameMode === 'crop' && cropStyle ? 'absolute max-w-none' : 'relative z-10 size-full object-contain'}
            style={{ ...(frameMode === 'crop' && cropStyle ? cropStyle : { transform: `scale(${frameScale / 100})` }), filter: lookFilter[videoFilter] ?? 'none' }}
            onTimeUpdate={onTimeUpdate}
            preload="auto"
            playsInline
            controls={nativeControls}
          />
        )}

        <CaptionOverlay
          words={words}
          time={time}
          style={style}
          scale={captionScale}
          position={captionPosition}
          x={captionX}
          y={captionY}
        />
        {channelName.trim() && <ChannelMark name={channelName} position={channelPosition} />}

        {!playing && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="grid size-16 place-items-center rounded-full bg-ink-900/70 pl-1 text-2xl text-ink-100 backdrop-blur-[2px]">
              {'\u25B6'}
            </span>
          </div>
        )}
      </div>

      <div className="mb-3 flex items-center gap-3 rounded-lg border border-white/[0.07] bg-black/20 px-3 py-2.5">
        <span className="numeric min-w-12 text-xs text-violet-200">
          {formatTimecode(elapsed)}
        </span>
        <input
          aria-label="Video timeline"
          type="range"
          min={0}
          max={duration}
          step={0.05}
          value={Math.min(duration, Math.max(0, elapsed))}
          onChange={(event) => {
            const next = startS + Number(event.target.value)
            if (video.current) video.current.currentTime = next
            if (blurVideo.current) blurVideo.current.currentTime = next
            if (secondaryVideo.current) secondaryVideo.current.currentTime = next
            setTime(next)
          }}
          style={{
            background: `linear-gradient(90deg, #a78bfa 0 ${(elapsed / duration) * 100}%, rgba(255,255,255,.12) ${(elapsed / duration) * 100}% 100%)`,
          }}
          className="clip-player-timeline h-1 min-w-8 flex-1 cursor-pointer accent-violet-400"
        />
        <span className="numeric min-w-12 text-right text-xs text-ink-500">
          {formatTimecode(duration)}
        </span>
      </div>

      <div className="clip-player-transport mt-3 flex w-full items-center gap-4">
        <button onClick={toggle} className="btn btn-quiet -ml-1 w-14 justify-start">
          {playing ? 'Pause' : 'Play'}
        </button>

        <VolumeControl
          volume={volume}
          muted={muted}
          onVolume={(next) => {
            setVolume(next)
            // Dragging the slider up is an unambiguous "I want to hear this".
            if (next > 0) setMuted(false)
          }}
          onToggleMute={() => setMuted((current) => !current)}
        />
      </div>

      {(muted || volume === 0) && (
        <p className="mt-2 text-xs text-sodium-500">
          Audio is muted â€” click the speaker to unmute.
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button onClick={runAudioCheck} disabled={checking} className="btn btn-quiet -ml-1">
          {checking ? 'Listeningâ€¦' : 'Test audio'}
        </button>
        <button
          onClick={() => setNativeControls((current) => !current)}
          className="btn btn-quiet"
        >
          {nativeControls ? 'Hide browser controls' : 'Browser controls'}
        </button>
      </div>

      {audioCheck && (
        <p
          className={`mt-1 max-w-prose text-xs leading-relaxed ${
            audioCheck.ok ? 'text-ink-400' : 'text-sodium-500'
          }`}
        >
          {audioCheck.detail}
        </p>
      )}
    </div>
  )
}

interface AudioCheck {
  ok: boolean
  peakDb: number | null
  detail: string
}

/**
 * Measure the real signal level leaving the video element.
 *
 * "Is it muted?" is otherwise unanswerable from inside the page: a muted tab, a
 * silenced app in the OS mixer, and audio routed to a disconnected output all
 * look identical, and none of them are distinguishable from a bug in here.
 *
 * ``captureStream`` taps the element's output rather than rerouting it, so
 * measuring cannot itself cause the silence being investigated. The analyser is
 * deliberately never connected to the context destination â€” doing so would play
 * the audio a second time.
 */
async function measureOutputLevel(element: HTMLVideoElement, expectedAudio: boolean): Promise<AudioCheck> {
  const capture =
    (element as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream ??
    (element as HTMLVideoElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream

  if (!capture) {
    return {
      ok: false,
      peakDb: null,
      detail: "This browser can't measure audio output. Try the browser controls instead.",
    }
  }

  const wasPaused = element.paused
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let peak = 0
  try {
    if (wasPaused) await element.play()
    await new Promise<void>((resolve) => {
      if (!element.paused && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return resolve()
      element.addEventListener('playing', () => resolve(), { once: true })
      window.setTimeout(resolve, 900)
    })
    stream = capture.call(element)
    if (stream.getAudioTracks().length === 0) {
      return {
        ok: false,
        peakDb: null,
        detail: expectedAudio
          ? 'The source contains an audio stream, but this browser could not expose it for measurement. Try Browser controls or check the exported file.'
          : 'The original video has no audio stream. Add a soundtrack in Audio bed if you want sound on the clip.',
      }
    }
    context = new AudioContext()
    await context.resume()
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    context.createMediaStreamSource(stream).connect(analyser)

    const samples = new Float32Array(analyser.fftSize)
    for (let i = 0; i < 24; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      analyser.getFloatTimeDomainData(samples)
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
    }
  } finally {
    stream?.getTracks().forEach((track) => track.stop())
    if (context && context.state !== 'closed') await context.close()
    if (wasPaused) element.pause()
  }

  if (peak <= 0.005) {
    return {
      ok: false,
      peakDb: null,
      detail:
        'The stream exists but the checked section is silent or near-silent. Scrub to speech, check the player mute control, or add a soundtrack.',
    }
  }

  const peakDb = 20 * Math.log10(peak)
  return {
    ok: true,
    peakDb,
    detail:
      `Audio is leaving the player at ${peakDb.toFixed(1)} dBFS â€” the app is producing sound. ` +
      'If you still hear nothing, it is between the browser and your speakers: right-click ' +
      'this tab and check for "Unmute site", then check Windows Volume Mixer and your ' +
      'output device.',
  }
}

/**
 * Position the source video so the preview box shows the crop the renderer will.
 *
 * Everything is expressed as a percentage of the crop window, which makes it
 * independent of how large the preview happens to be drawn. Returns null when
 * there is no crop path â€” the caller then falls back to a centre crop, which is
 * what the renderer does in that case too.
 */
function cropWindowStyle(
  cropPath: CropPath | null | undefined,
  elapsed: number,
): React.CSSProperties | null {
  if (!cropPath || cropPath.segments.length === 0) return null

  const segment =
    cropPath.segments.find((s) => elapsed >= s.start_s && elapsed < s.end_s) ??
    cropPath.segments[cropPath.segments.length - 1]

  // A fitted segment shows the whole frame over a blur rather than cropping.
  // Letting it fall through to object-contain is closer than any crop would be.
  if (segment.fit) return null

  const { x, y } = interpolate(segment.keyframes, elapsed)
  const { source_width: sourceW, source_height: sourceH } = cropPath

  return {
    width: `${(sourceW / segment.width) * 100}%`,
    height: `${(sourceH / segment.height) * 100}%`,
    left: `${(-x / segment.width) * 100}%`,
    top: `${(-y / segment.height) * 100}%`,
  }
}

/** Piecewise-linear lookup, matching croppath.axis_expression on the server. */
function interpolate(
  keyframes: { t: number; x: number; y: number }[],
  t: number,
): { x: number; y: number } {
  if (keyframes.length === 0) return { x: 0, y: 0 }
  if (keyframes.length === 1) return { x: keyframes[0].x, y: keyframes[0].y }

  if (t <= keyframes[0].t) return { x: keyframes[0].x, y: keyframes[0].y }
  const last = keyframes[keyframes.length - 1]
  if (t >= last.t) return { x: last.x, y: last.y }

  for (let i = 0; i < keyframes.length - 1; i += 1) {
    const a = keyframes[i]
    const b = keyframes[i + 1]
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t
      const ratio = span > 0 ? (t - a.t) / span : 0
      return { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }
    }
  }

  return { x: last.x, y: last.y }
}

/**
 * Mute toggle and volume slider.
 *
 * Not optional chrome: without it there is no way to see whether the preview is
 * silent because it's muted or because something upstream is wrong, and no way
 * to do anything about it. The slider stays visible rather than hiding behind a
 * hover, because "is this thing muted?" is a question you ask at a glance.
 */
function VolumeControl({
  volume,
  muted,
  onVolume,
  onToggleMute,
}: {
  volume: number
  muted: boolean
  onVolume: (value: number) => void
  onToggleMute: () => void
}) {
  const silent = muted || volume === 0

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={onToggleMute}
        className={`btn btn-quiet px-1 ${silent ? 'text-sodium-500' : ''}`}
        aria-label={silent ? 'Unmute' : 'Mute'}
        title={silent ? 'Unmute' : 'Mute'}
      >
        <SpeakerIcon silent={silent} level={volume} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={silent ? 0 : volume}
        onChange={(e) => onVolume(Number(e.target.value))}
        aria-label="Volume"
        className="h-1 w-28 cursor-pointer appearance-none rounded-full bg-ink-700 accent-sodium-500"
      />
    </div>
  )
}

function SpeakerIcon({ silent, level }: { silent: boolean; level: number }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M11 5 6 9H3v6h3l5 4V5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {silent ? (
        <path
          d="m16 9 5 6m0-6-5 6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      ) : (
        <>
          <path
            d="M15.5 9.5a3.5 3.5 0 0 1 0 5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          {level > 0.5 && (
            <path
              d="M18.5 7a7 7 0 0 1 0 10"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          )}
        </>
      )}
    </svg>
  )
}

/** Group words the way the ASS generator does, then show the active group. */
function CaptionOverlay({
  words,
  time,
  style,
  scale,
  position,
  x,
  y,
}: {
  words: Word[]
  time: number
  style: CaptionStyle | undefined
  scale: number
  position: 'top_left' | 'top_center' | 'top_right' | 'center_left' | 'center' | 'center_right' | 'bottom_left' | 'bottom_center' | 'bottom_right' | 'top' | 'bottom'
  x: number
  y: number
}) {
  if (!style || words.length === 0) return null

  const groups = groupWords(words, style.preview.maxWords)
  const active = groups.find((group) => time >= group[0].start && time <= group[group.length - 1].end)
  if (!active) return null

  const { primary, accent, allCaps, bold, outline, outlineWidth, boxed, sizeRatio, animation, scalePercent } = style.preview
  const aliases: Record<string, string> = { top: 'top_center', bottom: 'bottom_center' }
  const [row, column] = (aliases[position] ?? position).split('_')
  const rowPosition = { top: `${y}%` }
  const columnPosition = { left: `${x}%` }
  const positionTransform = `translate(${column === 'left' ? '0' : column === 'right' ? '-100%' : '-50%'}, ${row === 'top' ? '0' : row === 'bottom' ? '-100%' : '-50%'})`
  const alignment = column === 'left' ? 'left' : column === 'right' ? 'right' : 'center'
  const motionClass = ['fade', 'slide_up', 'slide_left', 'slide_right', 'fade_up', 'soft_pop', 'letter_settle', 'blur_in', 'scale_in', 'slide_down', 'color_settle'].includes(animation)
    ? `caption-motion-${animation}`
    : ''
  const wordEmphasis = ['pop', 'scale', 'word_reveal'].includes(animation)
  const karaoke = animation === 'karaoke' && Boolean(accent)

  return (
    <div
      className="pointer-events-none absolute z-40 w-[90%] max-w-[90%]"
      style={{ ...rowPosition, ...columnPosition, transform: positionTransform }}
    >
      <p
        key={`${style.key}-${active[0].start}`}
        className={'leading-[1.15] ' + motionClass}
        style={{
          textAlign: alignment,
          fontFamily: style.preview.font === 'Anton' ? 'Anton, Impact, sans-serif' : 'Inter, Arial, sans-serif',
          fontSize: `${sizeRatio * (scale / 100) * 100}cqh`,
          fontWeight: bold ? 600 : 400,
          textTransform: allCaps ? 'uppercase' : 'none',
          color: primary,
          WebkitTextStroke: boxed ? undefined : `${outlineWidth * 0.0520833}cqh ${outline}`,
          paintOrder: 'stroke fill',
          background: boxed ? 'rgba(0,0,0,0.78)' : undefined,
          padding: boxed ? '0.15em 0.4em' : undefined,
        }}
      >
        {active.map((word, index) => {
          const isActive = time >= word.start && time <= word.end
          const progress = Math.max(0, Math.min(1, (time - word.start) / Math.max(0.01, word.end - word.start)))
          return (
            <span
              key={`${word.start}-${index}`}
              style={{
                color: karaoke ? 'transparent' : wordEmphasis && isActive && accent ? accent : undefined,
                backgroundImage: karaoke ? `linear-gradient(90deg, ${primary} ${progress * 100}%, ${accent} ${progress * 100}%)` : undefined,
                backgroundClip: karaoke ? 'text' : undefined,
                WebkitBackgroundClip: karaoke ? 'text' : undefined,
                WebkitTextFillColor: karaoke ? 'transparent' : undefined,
                display: 'inline-block',
                transform: wordEmphasis && isActive && accent ? `scale(${scalePercent / 100})` : undefined,
                transition: 'transform 120ms cubic-bezier(0.16,1,0.3,1)',
                marginInline: '0.14em',
              }}
            >
              {allCaps ? word.text.toUpperCase() : word.text}
            </span>
          )
        })}
      </p>
    </div>
  )
}

function ChannelMark({
  name,
  position,
}: {
  name: string
  position: 'top_left' | 'top_center' | 'top_right'
}) {
  const placement = {
    top_left: 'left-[4.5%] text-left',
    top_center: 'left-1/2 -translate-x-1/2 text-center',
    top_right: 'right-[4.5%] text-right',
  }[position]
  return (
    <div className={`pointer-events-none absolute top-[4.5%] z-20 max-w-[90%] truncate rounded-md bg-black/55 px-3 py-1.5 text-xs font-semibold text-white shadow-lg backdrop-blur-sm ${placement}`}>
      {name}
    </div>
  )
}

function groupWords(words: Word[], maxWords: number): Word[][] {
  const groups: Word[][] = []
  let current: Word[] = []

  for (const [index, word] of words.entries()) {
    if (current.length > 0) {
      const gap = word.start - current[current.length - 1].end
      if (gap > 0.4 || current.length >= maxWords) {
        groups.push(current)
        current = []
      }
    }
    current.push(word)
    if (/[.!?â€¦]$/.test(word.text.trim()) && index !== words.length - 1) {
      groups.push(current)
      current = []
    }
  }
  if (current.length > 0) groups.push(current)
  return groups
}
