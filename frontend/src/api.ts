/**
 * Typed client for the StomstunnerStudio API.
 *
 * Same-origin throughout: the server hands out the built bundle, so there is no
 * base URL to configure and no CORS to negotiate.
 */

export interface Source {
  id: string
  type: string
  title: string
  url: string | null
  filename: string | null
  channel: string | null
  duration_s: number
  width: number | null
  height: number | null
  fps: number | null
  has_audio: boolean
  has_video: boolean
  created_at: string
}

export type JobStatus = 'queued' | 'running' | 'paused' | 'failed' | 'done' | 'cancelled'

export interface Job {
  id: string
  source_id: string
  status: JobStatus
  current_stage: string
  progress: number
  error: string | null
  provider: string
  created_at: string
  updated_at: string
  started_at: string | null
  finished_at: string | null
  source: Source | null
  audio_settings?: Pick<JobSettingsOverrides, 'music_enabled' | 'background_music_source_id' | 'music_volume' | 'source_audio_volume' | 'music_auto_pick'>
}

export interface ExportRecord {
  id: string
  clip_id: string
  ratio: string
  style: string
  size_bytes: number
  created_at: string
  download_url: string
}

export type SocialPlatform = 'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'x' | 'linkedin'

export interface SocialAccount {
  id: string
  platform: SocialPlatform
  name: string
  username: string
  zernio_account_id: string
  zernio_profile_id: string
  enabled: boolean
  status: string
  created_at: string
  updated_at: string
}

export interface ClipMetadata {
  clip_id: string
  title: string
  youtube_description: string
  captions: Record<string, string>
  hashtags: string[]
  hook: string
  category: string
  thumbnail_keywords: string[]
  posting_time_category: string
  privacy: Record<string, string | boolean>
  approved: boolean
  updated_at: string
}

export interface PublishingJob {
  id: string
  clip_id: string
  export_id: string
  account_id: string
  account_name: string
  account_username: string
  platform: SocialPlatform
  title: string
  description: string
  hashtags: string[]
  schedule_time: string | null
  status: string
  provider_post_id: string | null
  error: string | null
  retry_count: number
  created_at: string
  updated_at: string
  published_at: string | null
  approved: boolean
  dry_run: boolean
}

export interface AccountPost {
  platform?: string
  platformPostId?: string
  platformPostUrl?: string
  content?: string
  publishedAt?: string
  mediaType?: string
  thumbnailUrl?: string
  mediaItems?: { url?: string; type?: string; thumbnailUrl?: string }[]
  analytics?: { views?: number; likes?: number; comments?: number }
}

export interface AssistantConversation {
  id: string
  title: string
  created_at: string
  updated_at: string
}

export interface AssistantMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
}

export interface ZernioProfile {
  id: string
  name: string
}

export type ClipStatus = 'candidate' | 'kept' | 'discarded' | 'exported'

export interface Clip {
  id: string
  job_id: string
  rank: number
  start_s: number
  end_s: number
  duration_s: number
  start_word: number
  end_word: number
  title: string
  hook: string
  score: number
  reason: string
  status: ClipStatus
  user_trimmed: boolean
  caption_style: string
  ratio: string
  caption_scale: number
  caption_position: 'top_left' | 'top_center' | 'top_right' | 'center_left' | 'center' | 'center_right' | 'bottom_left' | 'bottom_center' | 'bottom_right' | 'top' | 'bottom'
  caption_x: number
  caption_y: number
  frame_mode: 'crop' | 'fit' | 'blur_background' | 'solid_background' | 'gameplay' | 'podcast_split'
  frame_scale: number
  face_scale: number
  face_x: number
  face_y: number
  game_scale: number
  game_x: number
  game_y: number
  frame_background: string
  video_filter: string
  channel_name: string
  channel_position: 'top_left' | 'top_center' | 'top_right'
  exports: ExportRecord[]
  metadata?: ClipMetadata | null
}

export interface Word {
  text: string
  start: number
  end: number
  speaker: string | null
}

export interface MusicSegmentSuggestion {
  music_duration_s: number
  clip_duration_s: number
  start_s: number
  end_s: number
  waveform: number[]
}

export interface CropKeyframe {
  t: number
  x: number
  y: number
}

export interface CropSegment {
  start_s: number
  end_s: number
  width: number
  height: number
  keyframes: CropKeyframe[]
  strategy: 'track' | 'wide' | 'general'
  zoom: number
  fit: boolean
}

/** Mirrors the backend crop-path data shape. */
export interface CropPath {
  source_width: number
  source_height: number
  segments: CropSegment[]
}

export interface CaptionStyle {
  key: string
  label: string
  description: string
  preview: {
    font: string
    primary: string
    accent: string | null
    outline: string
    outlineWidth: number
    bold: boolean
    allCaps: boolean
    sizeRatio: number
    marginRatio: number
    boxed: boolean
    animation: string
    scalePercent: number
    maxWords: number
  }
}

export interface ProviderStatus {
  name: string
  available: boolean
  detail: string
  models: string[]
  requires_key: boolean
  has_key: boolean
}

export interface Settings {
  active_provider: string
  providers: Record<string, { model: string; base_url: string | null }>
  whisper: { model: string; compute_type: string; language: string; diarization: boolean }
  clips: {
    min_duration_s: number
    max_duration_s: number
    max_clips: number
    moment_source: 'combined' | 'audio' | 'chat' | 'ai'
    lead_in_s: number
  }
  ingest: {
    ytdlp_format: string
    cookies_from_browser: string
    prefer_youtube_captions: boolean
  }
  export: {
    ratio: string
    caption_style: string
    loudness_lufs: number
    prefer_hardware_encoder: boolean
    crf: number
    write_srt: boolean
  }
  automation: {
    enabled: boolean
    mode: 'review' | 'auto_publish'
    account_ids: string[]
    routing_mode: 'all_selected' | 'random_one' | 'match_category'
    category_routes: Record<string, string[]>
    rights_confirmed: boolean
  }
  insecure_secret_storage: boolean
  keys_present: Record<string, boolean>
}

export interface SystemStatus {
  ready: boolean
  python_version: string
  platform: string
  ffmpeg_version: string | null
  has_libass: boolean
  nvenc_works: boolean
  accel: string
  gpu_name: string | null
  compute_type: string
  diarization_available: boolean
}

export interface JobSettingsOverrides {
  provider?: string
  whisper_model?: string
  language?: string
  diarization?: boolean
  min_duration_s?: number
  max_duration_s?: number
  max_clips?: number
  caption_style?: string
  ratio?: string
  caption_scale?: number
  caption_position?: Clip['caption_position']
  caption_x?: number
  caption_y?: number
  frame_mode?: 'crop' | 'fit' | 'blur_background' | 'solid_background' | 'gameplay' | 'podcast_split'
  frame_scale?: number
  frame_background?: string
  video_filter?: string
  channel_name?: string
  channel_position?: 'top_left' | 'top_center' | 'top_right'
  background_music_source_id?: string
  music_enabled?: boolean
  music_volume?: number
  source_audio_volume?: number
  music_auto_pick?: boolean
  moment_source?: 'combined' | 'audio' | 'chat' | 'ai'
  lead_in_s?: number
  layout?: 'fill' | 'fit'
  quality?: 'full-hd' | '4k'
}

export interface VideoPreset {
  id: string
  name: string
  settings: JobSettingsOverrides
  created_at: string
  updated_at: string
}

export interface IngestProgress {
  stage: string
  percent: number
  downloaded: number
  total: number
  error: string | null
}

/** An API error carrying the server's message and its actionable hint. */
export class ApiError extends Error {
  hint: string
  status: number

  constructor(message: string, status: number, hint = '') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.hint = hint
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    let hint = ''
    try {
      const body = await response.json()
      const detail = body.detail
      if (typeof detail === 'string') {
        message = detail
      } else if (detail && typeof detail === 'object') {
        // The ingest endpoints return {message, hint} so the UI can show the
        // fix alongside the failure.
        message = detail.message ?? message
        hint = detail.hint ?? ''
      }
    } catch {
      /* Response had no JSON body; the status line is the best we have. */
    }
    throw new ApiError(message, response.status, hint)
  }

  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  health: () => request<{ status: string; version: string }>('/api/health'),
  system: () => request<SystemStatus>('/api/system'),
  fetchModels: () => request<void>('/api/system/models', { method: 'POST' }),

  listSources: () => request<Source[]>('/api/sources'),

  getIngestProgress: (ingestId: string) =>
    request<IngestProgress>(`/api/sources/ingest/${ingestId}/progress`),

  ingestYouTube: (url: string, cookiesFromBrowser?: string, ingestId?: string, audioOnly = false) =>
    request<Source>('/api/sources/youtube', {
      method: 'POST',
      body: JSON.stringify({
        url,
        cookies_from_browser: cookiesFromBrowser || null,
        ingest_id: ingestId || null,
        audio_only: audioOnly,
      }),
    }),
  getSource: (sourceId: string) => request<Source>(`/api/sources/${sourceId}`),
  deleteAudioSource: (sourceId: string) => request<void>(`/api/sources/${sourceId}`, { method: 'DELETE' }),
  sourceMediaUrl: (sourceId: string) => `/api/sources/${sourceId}/media`,

  uploadSource: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<Source>('/api/sources/upload', { method: 'POST', body: form })
  },

  listJobs: (limit = 25) => request<Job[]>(`/api/jobs?limit=${limit}`),
  listPresets: () => request<VideoPreset[]>('/api/presets'),
  createPreset: (name: string, settings: JobSettingsOverrides) =>
    request<VideoPreset>('/api/presets', { method: 'POST', body: JSON.stringify({ name, settings }) }),
  deletePreset: (id: string) => request<void>(`/api/presets/${id}`, { method: 'DELETE' }),
  getJob: (id: string) => request<Job>(`/api/jobs/${id}`),

  createJob: (sourceId: string, settings: JobSettingsOverrides = {}) =>
    request<Job>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ source_id: sourceId, settings }),
    }),

  cancelJob: (id: string) => request<Job>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  pauseJob: (id: string) => request<Job>(`/api/jobs/${id}/pause`, { method: 'POST' }),
  resumeJob: (id: string) => request<Job>(`/api/jobs/${id}/resume`, { method: 'POST' }),
  retryJob: (id: string) => request<Job>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  deleteJob: (id: string) => request<void>(`/api/jobs/${id}`, { method: 'DELETE' }),

  listClips: (jobId: string) => request<Clip[]>(`/api/jobs/${jobId}/clips`),
  createManualClip: (jobId: string, payload: { start_s: number; end_s: number; title: string }) =>
    request<Clip>(`/api/jobs/${jobId}/clips/manual`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getClip: (clipId: string) => request<Clip>(`/api/clips/${clipId}`),
  deleteExport: (clipId: string, exportId: string) => request<void>(`/api/clips/${clipId}/exports/${exportId}`, { method: 'DELETE' }),

  getCropPath: (clipId: string) => request<CropPath>(`/api/clips/${clipId}/crop-path`),
  getClipWords: (clipId: string) => request<Word[]>(`/api/clips/${clipId}/words`),
  suggestMusicSegment: (clipId: string, sourceId: string) =>
    request<MusicSegmentSuggestion>(`/api/clips/${clipId}/music-segment?source_id=${encodeURIComponent(sourceId)}`),

  patchClip: (
    clipId: string,
    patch: { start_s?: number; end_s?: number; title?: string; status?: ClipStatus },
  ) => request<Clip>(`/api/clips/${clipId}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  patchCaptions: (
    clipId: string,
    patch: Partial<Pick<Clip, 'caption_style' | 'ratio' | 'caption_scale' | 'caption_position' | 'caption_x' | 'caption_y' | 'frame_mode' | 'frame_scale' | 'face_scale' | 'face_x' | 'face_y' | 'game_scale' | 'game_x' | 'game_y' | 'frame_background' | 'video_filter' | 'channel_name' | 'channel_position'>> & { words?: Word[] },
  ) =>
    request<Clip>(`/api/clips/${clipId}/captions`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  exportClip: (clipId: string, settings: {
    ratio?: string
    style?: string
    caption_scale?: number
    caption_position?: Clip['caption_position']
    caption_x?: number
    caption_y?: number
    frame_mode?: JobSettingsOverrides['frame_mode']
    frame_scale?: number
    face_scale?: number
    face_x?: number
    face_y?: number
    game_scale?: number
    game_x?: number
    game_y?: number
    frame_background?: string
    video_filter?: string
    channel_name?: string
    channel_position?: JobSettingsOverrides['channel_position']
    write_srt?: boolean
    music_enabled?: boolean
    background_music_source_id?: string
    music_volume?: number
    source_audio_volume?: number
    music_auto_pick?: boolean
    music_start_s?: number
  }) =>
    request<ExportRecord>(`/api/clips/${clipId}/export`, {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  captionStyles: () => request<CaptionStyle[]>('/api/caption-styles'),
  providerStatus: () => request<ProviderStatus[]>('/api/providers/status'),
  testActiveProvider: () => request<{ ok: boolean; provider: string; model: string; detail: string }>('/api/providers/test', { method: 'POST' }),

  publishingStatus: () => request<{ zernio_key_present: boolean }>('/api/publishing/status'),
  saveZernioKey: (value: string) => request<void>('/api/publishing/key', {
    method: 'PUT', body: JSON.stringify({ value }),
  }),
  deleteZernioKey: () => request<void>('/api/publishing/key', { method: 'DELETE' }),
  zernioProfiles: () => request<ZernioProfile[]>('/api/publishing/profiles'),
  socialAccounts: () => request<SocialAccount[]>('/api/publishing/accounts'),
  syncSocialAccounts: () => request<SocialAccount[]>('/api/publishing/accounts/sync', { method: 'POST' }),
  addSocialAccount: (data: Pick<SocialAccount, 'platform' | 'name' | 'username' | 'zernio_account_id' | 'zernio_profile_id'>) =>
    request<SocialAccount>('/api/publishing/accounts', { method: 'POST', body: JSON.stringify(data) }),
  patchSocialAccount: (id: string, data: Partial<Pick<SocialAccount, 'name' | 'username' | 'zernio_profile_id' | 'enabled'>>) =>
    request<SocialAccount>(`/api/publishing/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  removeSocialAccount: (id: string) => request<void>(`/api/publishing/accounts/${id}`, { method: 'DELETE' }),
  accountConnectUrl: (platform: SocialPlatform, profile_id: string) =>
    request<{ auth_url: string }>('/api/publishing/connect-url', {
      method: 'POST', body: JSON.stringify({ platform, profile_id }),
    }),
  getClipMetadata: (clipId: string) => request<ClipMetadata>(`/api/publishing/metadata/${clipId}`),
  generateClipMetadata: (clipId: string) => request<ClipMetadata>(`/api/publishing/metadata/${clipId}/generate`, { method: 'POST' }),
  saveClipMetadata: (clipId: string, metadata: Omit<ClipMetadata, 'clip_id' | 'updated_at'>) =>
    request<ClipMetadata>(`/api/publishing/metadata/${clipId}`, { method: 'PUT', body: JSON.stringify(metadata) }),
  publishingJobs: (accountId?: string) => request<PublishingJob[]>(`/api/publishing/queue${accountId ? `?account_id=${accountId}` : ''}`),
  publishingAnalytics: () => request<{ totals: Record<string, number>; posts_tracked: number; snapshots: Array<{ publishing_job_id: string; title: string; platform: string; account_name: string; views: number | null; likes: number | null; comments: number | null; shares: number | null; reach: number | null; fetched_at: string }> }>('/api/publishing/analytics'),
  automationRuns: () => request<Array<{ id: string; job_id: string; clip_id: string; title: string; status: string; detail: string; updated_at: string }>>('/api/publishing/automation/runs'),
  queuePublishing: (body: { export_id: string; account_ids: string[]; schedule_time: string | null; publish_now: boolean; dry_run: boolean; approved: boolean }) =>
    request<{ jobs: PublishingJob[]; sent: boolean }>('/api/publishing/queue', { method: 'POST', body: JSON.stringify(body) }),
  refreshPublishing: () => request<PublishingJob[]>('/api/publishing/queue/refresh', { method: 'POST' }),
  retryPublishing: (id: string) => request<PublishingJob>(`/api/publishing/queue/${id}/retry`, { method: 'POST' }),
  accountHistory: (id: string) => request<Record<string, unknown>[]>(`/api/publishing/accounts/${id}/history`),
  syncAccountPosts: (id: string) => request<AccountPost[]>(`/api/publishing/accounts/${id}/sync-posts`, { method: 'POST' }),
  exportQuality: (id: string) => request<{ status: string; checks: Array<{ name: string; passed: boolean; detail: string }> }>(`/api/exports/${id}/quality`),

  assistantStatus: () => request<{ provider: string; endpoint: string; model: string; configured: boolean }>('/api/assistant/status'),
  assistantConversations: () => request<AssistantConversation[]>('/api/assistant/conversations'),
  assistantConversation: (id: string) => request<AssistantConversation & { messages: AssistantMessage[] }>(`/api/assistant/conversations/${id}`),
  assistantChat: (message: string, conversation_id?: string) => request<{
    conversation: AssistantConversation
    user_message: AssistantMessage
    assistant_message: AssistantMessage
  }>('/api/assistant/chat', { method: 'POST', body: JSON.stringify({ message, conversation_id }) }),
  deleteAssistantConversation: (id: string) => request<void>(`/api/assistant/conversations/${id}`, { method: 'DELETE' }),

  getSettings: () => request<Settings>('/api/settings'),
  putSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  putSecret: (key: string, value: string) =>
    request<void>('/api/settings/secrets', {
      method: 'PUT',
      body: JSON.stringify({ key, value }),
    }),

  deleteSecret: (key: string) =>
    request<void>(`/api/settings/secrets/${key}`, { method: 'DELETE' }),

  mediaUrl: (jobId: string) => `/api/jobs/${jobId}/media`,
}

/** Format seconds as m:ss, or h:mm:ss past an hour. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Format seconds as timecode with centiseconds, for trim handles. */
export function formatTimecode(seconds: number): string {
  const total = Math.max(0, seconds)
  const cs = Math.floor((total % 1) * 100)
  const s = Math.floor(total) % 60
  const m = Math.floor(total / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(m)}:${pad(s)}.${pad(cs)}`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}
