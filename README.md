# StomstunnerStudio

**Open-source, local-first AI video clipper.** Long video in → ranked, caption-burned, speaker-tracked 9:16 clips out.

[![CI](https://github.com/stomstunner/StomstunnerStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/stomstunner/StomstunnerStudio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Python 3.11 | 3.12](https://img.shields.io/badge/python-3.11%20%7C%203.12-blue.svg)](https://www.python.org/)

Paste a YouTube link or drop a file. StomstunnerStudio transcribes it, uses an LLM to find the moments worth clipping, reframes them to vertical while tracking whoever is speaking, burns in animated captions, and exports platform-ready MP4s.

The clip workflow needs no account and runs on your machine. Optional publishing
uses Zernio: after you approve a post, the selected exported MP4 is uploaded to
Zernio for delivery. No uploads to StomstunnerStudio's authors, no watermarks, no subscription.

---

## Why this exists

Existing open-source clippers stop at "works on my machine" — no UI, janky reframing, ugly captions. StomstunnerStudio ships the whole loop: ingest → clips → review → export.

Two ways to run it:

- **Fully local** — Whisper + Ollama. Nothing leaves your machine, no API costs.
- **Bring your own key** — Anthropic, OpenAI, Gemini, or any OpenAI-compatible endpoint (OpenRouter, Groq, DeepSeek, LM Studio) for better clip selection.

Only transcript *text* is sent to an AI provider — never video or audio. With Ollama, no AI request leaves your machine. If you explicitly approve publishing through Zernio, the selected exported video and post metadata are sent to Zernio and the connected social platform.

## Status

Working end to end: ingest, transcription, highlight detection across four providers, speaker-tracked reframing, four caption styles, export at three aspect ratios, and the full review UI. Verified on real footage — see [what "verified" means](#what-has-and-hasnt-been-verified).

Pre-1.0. The reframe quality bar hasn't been validated against a fixed golden set yet; version 0.2.0 remains an early release.

## Requirements

| | |
|---|---|
| **Python** | 3.11 or 3.12 — **not 3.13.** MediaPipe publishes no 3.13 wheels and the reframe stage needs it. |
| **ffmpeg** | A *full* build with `libass` and `libx264`. Both `ffmpeg` and `ffprobe` on PATH. See below — the default package is the wrong one on macOS and Windows. |
| **Node** | 20+, to build the UI. Not needed at runtime. |
| **GPU** | Optional. NVIDIA or Apple Silicon speeds up transcription several-fold; CPU works, just slower. |

`stomstunnerstudio doctor` checks all of this and tells you exactly what to fix. Run it before anything else.

### Installing ffmpeg correctly

Captions are burned in with **libass**, and on two platforms the obvious package doesn't include it. It installs cleanly, then fails to burn a single caption.

**macOS** — Homebrew split the formula; the plain one is a reduced build:

```bash
brew install ffmpeg-full
```

If you already installed the plain one: `brew unlink ffmpeg && brew link --force --overwrite ffmpeg-full`.

**Windows** — install the *full* build, not `Gyan.FFmpeg.Essentials`:

```bash
winget install --id Gyan.FFmpeg --exact --version 9.1
```

**Linux** — the distro package is fine:

```bash
sudo apt install ffmpeg
```

## Quickstart

Windows par Hinglish mein step-by-step setup aur daily start ke liye [START_HERE.md](START_HERE.md) dekhein.

```bash
git clone https://github.com/stomstunner/StomstunnerStudio.git
```

```bash
cd StomstunnerStudio && uv venv --python 3.11 && uv pip install -e ".[dev]"
```

```bash
cd frontend && npm install && npm run build && cd ..
```

```bash
stomstunnerstudio doctor
```

```bash
stomstunnerstudio serve
```

That opens `http://localhost:8000`. If you don't use [uv](https://docs.astral.sh/uv/), a plain `python -m venv .venv` and `pip install -e ".[dev]"` works the same way.

### Add a provider

Clip selection needs a language model. Either paste a key in **Settings → Keys**, or:

```bash
stomstunnerstudio config set-secret anthropic
```

Keys go into your OS keyring — Credential Manager, Keychain, or Secret Service — never into a config file. If no keyring backend exists, StomstunnerStudio falls back to a file **and says so**, in the UI and in `doctor`.

For a fully local setup, install [Ollama](https://ollama.com) and pull a model instead:

```bash
ollama pull llama3.1:8b
```

Clip quality tracks model quality closely. A 7B model returns valid JSON full of mediocre picks; a frontier model is noticeably better at spotting a real hook. That's the honest trade for running offline.

### Publish a reviewed clip

Open **Publishing**, save a Zernio API key, and connect accounts through the
Zernio OAuth flow. Sync accounts before sending; manually entered account IDs
remain unverified until Zernio returns them. Generate and edit metadata from the
clip transcript, preview the exported MP4, confirm publishing rights, and approve
the post. Dry run is on by default and sends no media or post request. Live
publish and schedule require an explicit approval and a connected account.

YouTube, Instagram, TikTok, Facebook, X, and LinkedIn still require eligible
developer apps and account permissions. TikTok additionally requires a privacy
level, a content preview confirmation, and express consent. Platform API access,
limits, or fees are controlled by Zernio and the platform.

### Optional extras

```bash
uv pip install -e ".[gpu]"
```

CUDA runtime libraries for NVIDIA GPUs. Install these if `doctor` reports that CTranslate2 can't see your GPU — pip puts them somewhere the OS loader doesn't search, and StomstunnerStudio registers the location itself. On macOS this deliberately installs nothing: there's no CUDA there, and Apple Silicon takes the CPU path.

```bash
uv pip install -e ".[diarization]"
```

Speaker diarization via WhisperX — what lets the reframe stage cut to whoever is talking in a multi-person video. Pulls PyTorch (large), and needs a HuggingFace token plus acceptance of the gated pyannote model licences.

### Docker

The guaranteed path — ffmpeg, Python version, and fonts all pinned:

```bash
docker compose -f docker/compose.yaml up --build
```

```bash
docker compose -f docker/compose.yaml --profile gpu up --build
```

## Using it

Everything the UI does is also on the CLI:

| command | does |
|---|---|
| `stomstunnerstudio doctor` | check this machine and explain what's missing |
| `stomstunnerstudio serve` | start the web app |
| `stomstunnerstudio clip <url\|file>` | run the whole pipeline and export |
| `stomstunnerstudio jobs` | list recent jobs |
| `stomstunnerstudio providers` | check which providers are reachable |
| `stomstunnerstudio styles` | list caption presets |
| `stomstunnerstudio config show` | print settings |
| `stomstunnerstudio update-ytdlp` | update yt-dlp after a YouTube change |

### Caption styles

| style | look |
|---|---|
| `bold_pop` | chunky white, heavy outline, spoken word grows and turns yellow |
| `karaoke_fill` | words fill with colour exactly as they're spoken |
| `clean_lower` | minimal lower third, no animation |
| `boxed` | high-contrast text on a solid block |

Fonts are bundled under the SIL Open Font License, so nothing is fetched at runtime.

## Troubleshooting

Everything here is a real failure hit during development, not hypothetical.

**`stomstunnerstudio doctor` says Python is wrong.** You're on 3.13. MediaPipe has no wheels for it. `uv venv --python 3.11`.

**Transcription fails with "Library cublas64_12.dll is not found".** The CUDA runtime libraries aren't installed. `uv pip install -e ".[gpu]"`. StomstunnerStudio registers their location itself — pip installs them somewhere the OS loader doesn't search, which is why the error is so unhelpful.

**Windows closes during transcription with an access violation in `MSVCP140.dll`.** Reinstall the project dependencies with `uv pip install -e ".[dev]"`. On Windows, StomstunnerStudio installs a recent MSVC runtime into the virtual environment so native inference wheels don't depend on an outdated system copy.

**"Requested int8_float16 compute type, but the target device does not support..."** Clear `whisper.compute_type` in `~/.stomstunnerstudio/config.json` and let StomstunnerStudio choose. It queries the backend for what's actually supported rather than guessing from your GPU model.

**Captions don't appear in exports, or ffmpeg says "No such filter: ass".** Your ffmpeg has no libass. `doctor` reports this and prints the right command for your platform. On macOS that means `brew install ffmpeg-full`, not `brew install ffmpeg`; on Windows the full Gyan build, not "essentials".

**YouTube downloads fail with a bot check.** As of 2026, YouTube blocks most anonymous downloads and proof-of-origin tokens no longer clear it. Set **Settings → Ingest → cookies from browser** to a browser you're signed into, and **close that browser** first — it locks its cookie database while running. Uploading a file always works and needs none of this.

**Exports are slower than expected.** Check `doctor` for GPU encoding. A build can list `h264_nvenc` and still be unusable if your driver is older than the NVENC API it was compiled against; StomstunnerStudio probes this and falls back to CPU encoding, which is identical quality and just slower.

**Progress appears to pause at 55%.** The percentage alone does not identify the stage. If the job says **Reframe**, CPU face and shot analysis can take a while. If a highlight provider returns no usable clips, StomstunnerStudio now quickly ranks sentence-bounded transcript clips locally instead of waiting through long rate-limit retries. You can also choose **Manual edit** beside the URL field; transcription and AI clipping continue, then the manual editor opens with transcript captions when the transcript is ready. Automatic highlight detection remains the primary path.

**Browser console shows `ws://127.0.0.1:5500/...` from `reload.js`.** This is VS Code Live Server's browser reload client, not StomstunnerStudio. Stop Live Server / its **Go Live** session and open the app directly at `http://127.0.0.1:8000`.

**No sound in the review player.** Click **Test audio** under the player. It measures the actual signal leaving the video element and tells you whether the problem is in StomstunnerStudio or between your browser and your speakers.

## How it works

```
ingest → prepare → transcribe → highlights → reframe → captions → export
```

Each stage writes artifacts to `~/.stomstunnerstudio/work/{job_id}/`, so a retry resumes at the stage that failed rather than starting over. Two decisions carry most of the design:

**Highlight detection returns word indices, not timestamps.** Models are unreliable at arithmetic and completely reliable at copying a number they can see. Timing is looked up from measured word timings afterwards.

**Crop paths never interpolate across a cut.** Shots are detected first and framed independently. Panning through an edit is the most obvious sign of an auto-reframed video.

[ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the rest, including why several odd-looking choices exist.

## What has and hasn't been verified

**Has been:** the full pipeline on real talking-head footage, asserted end to end — 1080×1920 h264/yuv420p output, AAC at −14 LUFS, crop segments tiling each clip without gaps, captions burned in, framing correctly following a cut to a second speaker. Run it yourself:

```bash
STOMSTUNNERSTUDIO_E2E_MEDIA=/path/to/clip.mp4 pytest -m e2e
```

**Hasn't been:** the §6.4 reframe acceptance bar — no visible jitter, no cut-off faces, speaker on screen ≥95% of speaking time — against a fixed three-video golden set. The mechanics have unit coverage, but "looks right on footage I picked" isn't the bar. This remains a pre-1.0 release limitation.

Also unverified: whether the clip *picks* are good. That's a judgement call about your material and your model, and no test settles it.

## Non-goals

Deliberate, not oversights:

- **No direct platform passwords or credentials.** Publishing uses authorized account connections through the configured publishing provider.
- **No cloud version, no accounts, no telemetry.**
- **No timeline editor** beyond trim handles and caption edits.
- **No DRM circumvention**, ever.

## Contributing

Prompts and caption styles are the highest-leverage places to start, and neither needs deep knowledge of the codebase — `backend/autoclip/prompts/highlight_v1.txt` is plain text and affects output quality more than most code changes. See [CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Legal

StomstunnerStudio bundles [yt-dlp](https://github.com/yt-dlp/yt-dlp). **Only download content you own or have the rights to process.** StomstunnerStudio contains no workarounds for DRM or paywalled content and never will.

## License

MIT — see [LICENSE](LICENSE). Bundled fonts (Anton, Inter) are under the SIL Open Font License.
