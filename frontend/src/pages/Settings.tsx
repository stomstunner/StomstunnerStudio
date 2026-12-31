import { useEffect, useState } from 'react'

import { api, type ProviderStatus, type Settings as SettingsData, type SystemStatus } from '../api'
import { ErrorNote } from '../components/ErrorNote'

const SECRET_LABELS: Record<string, string> = {
  anthropic: 'Anthropic API key',
  openai: 'Provider API key (OpenAI-compatible)',
  gemini: 'Google Gemini API key',
  huggingface_token: 'HuggingFace token',
}

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI-compatible: FreeLLMAPI, OpenAI, OpenRouter, Groq, DeepSeek, and more',
  ollama: 'Ollama: local models, no API key',
  anthropic: 'Anthropic: Claude',
  gemini: 'Google: Gemini',
}
const ENDPOINTS: Record<string, string> = {
  'FreeLLMAPI (local)': 'http://127.0.0.1:31415/v1',
  OpenAI: 'https://api.openai.com/v1',
  OpenRouter: 'https://openrouter.ai/api/v1',
  Groq: 'https://api.groq.com/openai/v1',
  DeepSeek: 'https://api.deepseek.com/v1',
  Together: 'https://api.together.xyz/v1',
  'LM Studio (local)': 'http://localhost:1234/v1',
}

export function Settings() {
  const [settings, setSettings] = useState<SettingsData | null>(null)
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [system, setSystem] = useState<SystemStatus | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [saved, setSaved] = useState(false)
  const [routeTest, setRouteTest] = useState<{ ok: boolean; provider: string; model: string; detail: string } | null>(null)
  const [testingRoute, setTestingRoute] = useState(false)

  const reload = () => {
    void api.getSettings().then(setSettings).catch((e) => setError(e as Error))
    void api.providerStatus().then(setProviders).catch(() => undefined)
    void api.system().then(setSystem).catch(() => undefined)
  }

  useEffect(reload, [])

  const patch = async (update: Partial<SettingsData>) => {
    setError(null)
    try {
      setSettings(await api.putSettings(update))
      setSaved(true)
      setTimeout(() => setSaved(false), 1600)
    } catch (err) {
      setError(err as Error)
    }
  }

  if (!settings) return <p className="pt-24 text-sm text-zinc-500">Loading workspace...</p>

  const testRoute = async () => {
    setTestingRoute(true)
    setRouteTest(null)
    try {
      setRouteTest(await api.testActiveProvider())
    } catch (err) {
      setRouteTest({ ok: false, provider: settings.active_provider, model: settings.providers[settings.active_provider]?.model ?? '', detail: (err as Error).message })
    } finally {
      setTestingRoute(false)
      void api.providerStatus().then(setProviders).catch(() => undefined)
    }
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7 flex items-end justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-400">StomstunnerStudio</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-white md:text-[42px]">Workspace settings</h1>
          <p className="mt-2 text-sm text-zinc-500">Configure AI models, processing and exports.</p>
        </div>
        <span
          className="mb-1 rounded-full border border-emerald-400/20 bg-emerald-400/[0.08] px-3 py-1.5 text-xs text-emerald-300 transition-opacity"
          style={{ opacity: saved ? 1 : 0 }}
        >
          Saved
        </span>
      </div>

      {error && (
        <div className="mt-6">
          <ErrorNote error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {settings.insecure_secret_storage && (
        <p className="mt-6 border-l-2 border-sodium-600 pl-4 text-sm leading-relaxed text-ink-300">
          No OS keyring is available on this machine, so API keys are stored in plain text
          in <code className="text-ink-200">config.json</code>. On headless Linux, installing
          a Secret Service provider or <code className="text-ink-200">keyrings.alt</code>{' '}
          fixes this.
        </p>
      )}

      <Section title="AI provider" note="The selected provider powers highlight detection and AI metadata. OpenAI-compatible endpoints also connect hosted and local services.">
        <div className="grid gap-5 lg:grid-cols-2">
          <Select label="Active provider" value={settings.active_provider} onChange={(value) => patch({ active_provider: value })} options={['openai', 'ollama', 'anthropic', 'gemini']} labels={PROVIDER_LABELS} />
          {(() => {
            const route = providers.find((provider) => provider.name === settings.active_provider)
            return <div className="rounded-xl border border-white/[0.07] bg-black/10 px-4 py-3">
              <div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold text-zinc-100">Connection check</span><div className="flex gap-3"><button type="button" onClick={() => void api.providerStatus().then(setProviders)} className="text-xs font-semibold text-violet-300 hover:text-white">Refresh</button><button type="button" disabled={testingRoute} onClick={() => void testRoute()} className="text-xs font-semibold text-violet-300 hover:text-white disabled:opacity-50">{testingRoute ? 'Testing...' : 'Test request'}</button></div></div>
              <p className={`mt-2 text-xs ${route?.available ? 'text-emerald-300' : 'text-amber-300'}`}>{route ? (route.available ? `Endpoint available: ${route.detail}` : route.detail) : 'Checking provider...'}</p>
              {route?.models?.length ? <p className="mt-1 truncate text-[11px] text-zinc-500">Models: {route.models.slice(0, 5).join(', ')}</p> : null}
              {routeTest && routeTest.provider === settings.active_provider && <p role="status" className={`mt-2 break-words text-xs ${routeTest.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{routeTest.ok ? `Request passed (${routeTest.model}).` : `Request failed (${routeTest.model}): ${routeTest.detail}`}</p>}
            </div>
          })()}
        </div>
        {(settings.active_provider === 'openai' || settings.active_provider === 'ollama') && <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Select label="Endpoint preset" value={Object.entries(ENDPOINTS).find(([, url]) => url === settings.providers[settings.active_provider]?.base_url)?.[0] ?? 'Custom endpoint'} onChange={(label) => { const endpoint = ENDPOINTS[label]; if (endpoint) patch({ providers: { [settings.active_provider]: { ...settings.providers[settings.active_provider], base_url: endpoint } } }) }} options={[...Object.keys(ENDPOINTS), 'Custom endpoint']} hint="OpenAI-compatible URLs also support OpenRouter, Groq, DeepSeek, Together, LM Studio and vLLM." />
          <Field label="API endpoint" value={settings.providers[settings.active_provider]?.base_url ?? ''} placeholder={settings.active_provider === 'ollama' ? 'http://localhost:11434' : ENDPOINTS['FreeLLMAPI (local)']} onCommit={(value) => patch({ providers: { [settings.active_provider]: { ...settings.providers[settings.active_provider], base_url: value } } })} />
        </div>}
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Field label="Model name" value={settings.providers[settings.active_provider]?.model ?? ''} placeholder={settings.active_provider === 'ollama' ? 'qwen2.5:14b' : 'Enter provider model ID'} hint={settings.active_provider === 'ollama' ? 'Pull a model first, e.g. ollama pull qwen2.5:14b.' : 'Use the exact model ID accepted by this provider.'} onCommit={(value) => patch({ providers: { [settings.active_provider]: { ...settings.providers[settings.active_provider], model: value } } })} />
          {settings.active_provider !== 'ollama' ? <SecretField secretKey={settings.active_provider} label={SECRET_LABELS[settings.active_provider] ?? 'Provider API key'} present={settings.keys_present[settings.active_provider] ?? false} onChanged={reload} onError={setError} /> : <div className="rounded-xl border border-violet-400/15 bg-violet-400/[0.04] p-4 text-xs leading-relaxed text-zinc-400">Ollama runs on your computer and needs no cloud key. Start Ollama and pull a model before selecting it. Transcription uses your configured Whisper setup.</div>}
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {['openai', 'ollama', 'anthropic', 'gemini'].map((name) => {
            const item = providers.find((provider) => provider.name === name)
            const label = name === 'openai' ? 'OpenAI-compatible' : name === 'ollama' ? 'Ollama Local' : name === 'anthropic' ? 'Anthropic Claude' : 'Google Gemini'
            return <button key={name} type="button" onClick={() => patch({ active_provider: name })} className={`rounded-xl border px-3 py-3 text-left transition ${settings.active_provider === name ? 'border-violet-400/50 bg-violet-500/[0.1]' : 'border-white/[0.07] bg-black/10 hover:border-white/20'}`}><span className="block text-xs font-semibold text-zinc-100">{label}</span><span className={`mt-1 block truncate text-[10px] ${item?.available ? 'text-emerald-300' : 'text-zinc-500'}`}>{item?.available ? 'Ready' : item?.detail || 'Not checked'}</span></button>
          })}
        </div>
      </Section>

      <Section title="Other credentials" note="Stored in your OS keyring. Secret values are write-only.">
        <SecretField secretKey="huggingface_token" label={SECRET_LABELS.huggingface_token} present={settings.keys_present.huggingface_token ?? false} onChanged={reload} onError={setError} />
      </Section>

      <Section title="Transcription">
        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="Whisper model"
            value={settings.whisper.model}
            onChange={(value) => patch({ whisper: { ...settings.whisper, model: value } })}
            options={['tiny', 'base', 'small', 'medium', 'large-v3']}
          />
          <Field
            label="Language"
            hint="Leave empty to detect automatically."
            value={settings.whisper.language}
            placeholder="auto"
            onCommit={(value) => patch({ whisper: { ...settings.whisper, language: value } })}
          />
        </div>

        <label className="mt-5 flex items-start gap-3 text-sm text-ink-200">
          <input
            type="checkbox"
            checked={settings.whisper.diarization}
            disabled={!system?.diarization_available}
            onChange={(e) =>
              patch({ whisper: { ...settings.whisper, diarization: e.target.checked } })
            }
            className="mt-0.5 size-4 accent-sodium-500"
          />
          <span>
            Identify speakers
            {!system?.diarization_available && (
              <span className="mt-1 block text-xs text-ink-500">
                Needs the diarization extra:{' '}
                <code className="text-ink-300">uv pip install &apos;stomstunnerstudio[diarization]&apos;</code>
              </span>
            )}
          </span>
        </label>
      </Section>

      <Section title="Clips">
        <div className="grid gap-5 sm:grid-cols-3">
          <NumberField
            label="Min length (s)"
            value={settings.clips.min_duration_s}
            onCommit={(value) => patch({ clips: { ...settings.clips, min_duration_s: value } })}
          />
          <NumberField
            label="Max length (s)"
            value={settings.clips.max_duration_s}
            onCommit={(value) => patch({ clips: { ...settings.clips, max_duration_s: value } })}
          />
          <NumberField
            label="Max clips"
            value={settings.clips.max_clips}
            onCommit={(value) => patch({ clips: { ...settings.clips, max_clips: value } })}
          />
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Select
            label="Moment ranking"
            value={settings.clips.moment_source ?? 'combined'}
            onChange={(value) =>
              patch({
                clips: {
                  ...settings.clips,
                  moment_source: value as 'combined' | 'audio' | 'chat' | 'ai',
                },
              })
            }
            options={['combined', 'audio', 'chat', 'ai']}
            labels={{
              combined: 'AI + audio reactions',
              audio: 'Audio and speech',
              chat: 'Chat reactions',
              ai: 'AI highlights only',
            }}
          />
          <NumberField
            label="Lead-in (seconds)"
            value={settings.clips.lead_in_s ?? 6}
            onCommit={(value) => patch({ clips: { ...settings.clips, lead_in_s: value } })}
          />
        </div>
      </Section>

      <Section title="Ingest">
        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="YouTube cookies from"
            hint="YouTube blocks most anonymous downloads. Sign in in that browser and close it before downloading."
            value={settings.ingest.cookies_from_browser}
            onChange={(value) =>
              patch({ ingest: { ...settings.ingest, cookies_from_browser: value } })
            }
            options={['', 'chrome', 'firefox', 'edge', 'brave', 'chromium', 'safari']}
            labels={{ '': 'None' }}
          />
        </div>
      </Section>

      <Section title="Export">
        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="Default ratio"
            value={settings.export.ratio}
            onChange={(value) => patch({ export: { ...settings.export, ratio: value } })}
            options={['9:16', '1:1', '16:9']}
          />
          <NumberField
            label="Loudness target (LUFS)"
            value={settings.export.loudness_lufs}
            onCommit={(value) => patch({ export: { ...settings.export, loudness_lufs: value } })}
          />
        </div>

        <label className="mt-5 flex items-start gap-3 text-sm text-ink-200">
          <input
            type="checkbox"
            checked={settings.export.prefer_hardware_encoder}
            onChange={(e) =>
              patch({
                export: { ...settings.export, prefer_hardware_encoder: e.target.checked },
              })
            }
            className="mt-0.5 size-4 accent-sodium-500"
          />
          <span>
            Use GPU encoding when available
            {system && !system.nvenc_works && (
              <span className="mt-1 block text-xs text-ink-500">
                Not usable on this machine — exports will use the CPU encoder. Same quality,
                slower.
              </span>
            )}
          </span>
        </label>

        <label className="mt-4 flex items-center gap-3 text-sm text-ink-200">
          <input
            type="checkbox"
            checked={settings.export.write_srt}
            onChange={(e) => patch({ export: { ...settings.export, write_srt: e.target.checked } })}
            className="size-4 accent-sodium-500"
          />
          Also write an .srt sidecar
        </label>
      </Section>

      {system && (
        <Section title="This machine">
          <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <Row label="Platform" value={system.platform} />
            <Row label="Python" value={system.python_version} />
            <Row label="ffmpeg" value={system.ffmpeg_version ?? 'not found'} />
            <Row label="Acceleration" value={system.accel.toUpperCase()} />
            <Row label="Device" value={system.gpu_name ?? '—'} />
            <Row label="Whisper compute" value={system.compute_type} />
            <Row label="GPU encode" value={system.nvenc_works ? 'available' : 'unavailable'} />
            <Row label="Captions" value={system.has_libass ? 'libass present' : 'libass missing'} />
          </dl>
        </Section>
      )}
    </div>
  )
}

function Section({
  title,
  note,
  children,
}: {
  title: string
  note?: string
  children: React.ReactNode
}) {
  return (
    <section className="mt-5 rounded-2xl border border-white/[0.07] bg-[#111114] p-5 md:p-6">
      <div className="pb-4">
        <h2 className="text-sm font-bold text-zinc-100">{title}</h2>
        {note && <p className="mt-1 text-xs text-zinc-500">{note}</p>}
      </div>
      <div className="border-t border-white/[0.07] pt-5">{children}</div>
    </section>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 rounded-lg border border-white/[0.06] bg-black/10 px-3 py-2.5">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="numeric truncate text-right text-xs font-semibold text-zinc-200">{value}</dd>
    </div>
  )
}

/** Commits on blur rather than per keystroke, so a PUT isn't fired per letter. */
function Field({
  label,
  hint,
  value,
  placeholder,
  onCommit,
}: {
  label: string
  hint?: string
  value: string
  placeholder?: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  return (
    <label className="block">
      <span className="text-xs font-semibold text-zinc-400">{label}</span>
      <input
        className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-sm text-white outline-none transition placeholder:text-zinc-700 focus:border-violet-500"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== value && onCommit(draft)}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        spellCheck={false}
      />
      {hint && <span className="mt-1.5 block text-xs leading-snug text-ink-500">{hint}</span>}
    </label>
  )
}

function NumberField({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])

  return (
    <label className="block">
      <span className="text-xs font-semibold text-zinc-400">{label}</span>
      <input
        type="number"
        className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-3 text-sm text-white outline-none transition focus:border-violet-500"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const parsed = Number(draft)
          if (!Number.isNaN(parsed) && parsed !== value) onCommit(parsed)
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </label>
  )
}

function Select({
  label,
  hint,
  value,
  onChange,
  options,
  labels = {},
}: {
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
  options: string[]
  labels?: Record<string, string>
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold text-zinc-400">{label}</span>
      <select
        className="mt-2 w-full cursor-pointer rounded-lg border border-white/[0.08] bg-[#17171b] px-3 py-3 text-sm text-white outline-none transition focus:border-violet-500"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((option) => (
          <option key={option} value={option} className="bg-ink-850">
            {labels[option] ?? option}
          </option>
        ))}
      </select>
      {hint && <span className="mt-1.5 block text-xs leading-snug text-ink-500">{hint}</span>}
    </label>
  )
}

function SecretField({
  secretKey,
  label,
  present,
  onChanged,
  onError,
}: {
  secretKey: string
  label: string
  present: boolean
  onChanged: () => void
  onError: (error: Error) => void
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!value.trim()) return
    setBusy(true)
    try {
      await api.putSecret(secretKey, value.trim())
      setValue('')
      onChanged()
    } catch (err) {
      onError(err as Error)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    try {
      await api.deleteSecret(secretKey)
      onChanged()
    } catch (err) {
      onError(err as Error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-white/[0.07] bg-black/10 p-3">
      <label className="min-w-56 flex-1">
        <span className="text-xs font-semibold text-zinc-400">
          {label}
          {present && <span className="ml-2 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-300">Set</span>}
        </span>
        <input
          type="password"
          className="mt-2 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2.5 text-sm text-white outline-none placeholder:text-zinc-700 focus:border-violet-500"
          value={value}
          placeholder={present ? '••••••••••••' : 'paste to add'}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          autoComplete="off"
        />
      </label>
      <button onClick={save} disabled={!value.trim() || busy} className="btn btn-ghost">
        Save
      </button>
      {present && (
        <button onClick={remove} disabled={busy} className="btn btn-quiet">
          Remove
        </button>
      )}
    </div>
  )
}
