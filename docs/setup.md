# Setup

## 1. Install the tools

`yt-dlp` is required for videos (pages and PDFs do not need it). On macOS with
Homebrew:

```bash
brew install yt-dlp ffmpeg
```

`ffmpeg` is needed only for the Whisper fallback.

## 2. Pick a model

Choose **Provider** in Settings. **Auto-detect** is the default and only uses
local models.

### Local

The companion looks for a model in this order and uses the first that answers:

1. The **Endpoint URL** from Settings, if set.
2. Ollama on `http://127.0.0.1:11434`.
3. A llama.cpp `llama-server` on `http://127.0.0.1:8080`.
4. LM Studio on `http://127.0.0.1:1234`.
5. The **.gguf file** from Settings, served through `llama-server`, which the
   companion starts on a free local port and stops when it exits.

So an existing endpoint or model file is reused; the companion never downloads a
model itself.

With Ollama, pull a model once (any chat model works):

```bash
ollama pull llama3.2
```

**Model** in Settings selects which one to use. When empty, the first model
whose name contains "llama" is used, otherwise the first one listed.

### Your subscription (Claude, ChatGPT, Gemini)

Install the official CLI and sign in once in a terminal, then pick it as the
provider:

| Provider | Install and sign in | Plan |
| --- | --- | --- |
| Claude Code CLI | Install [Claude Code](https://code.claude.com), run `claude` and log in. | Claude Pro or Max |
| Codex CLI | Install [Codex](https://github.com/openai/codex), run `codex` and sign in with ChatGPT. | ChatGPT Plus or Pro |
| Gemini CLI | Install [Gemini CLI](https://github.com/google-gemini/gemini-cli), run `gemini` and sign in with Google. | Google account |

The companion finds the CLI on `PATH` (also `~/.local/bin`, `/opt/homebrew/bin`
and `/usr/local/bin`) and runs one headless request per summary, in an empty
temporary folder:

| CLI | Command |
| --- | --- |
| Claude Code | `claude -p --output-format text --tools "" --safe-mode --no-session-persistence [--model M]`, prompt on stdin, `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` removed so the subscription is used |
| Codex | `codex exec --skip-git-repo-check --sandbox read-only --ephemeral --output-last-message <file> [--model M] -`, prompt on stdin |
| Gemini | `gemini --approval-mode plan --output-format text [--model M] --prompt "..."`, prompt on stdin |

**Model** is optional; empty keeps the CLI's own default. Requests count against
your plan's usage limits.

### Anthropic API

Pick **Anthropic API**. The companion uses the official Anthropic SDK, which
finds credentials from `ant auth login` or `ANTHROPIC_API_KEY` in the
companion's environment:

```bash
ant auth login   # or export ANTHROPIC_API_KEY before npm run companion
```

**Model** defaults to `claude-opus-5-5`. On models that support it, refusals fall
back to another model on Anthropic's side (`fallbacks: "default"`).

### Other hosted APIs

**OpenAI-compatible endpoint** with an **Endpoint URL** that is not on this
computer (OpenAI, OpenRouter, Groq, Gemini's OpenAI endpoint...) sends
`OPENAI_API_KEY` from the companion's environment as a bearer token.

### Long content

Content longer than **Characters per request** is condensed part by part, then
summarized from the condensed notes. The default, 0, means automatic: 24000
characters for local models, 400000 for cloud models. Lower it for small local
models.

## 3. Optional: Whisper for videos without subtitles

Backends, in auto-detect order:

| Backend | Detected by | Model setting |
| --- | --- | --- |
| Transcription endpoint | **Transcription endpoint URL** is set. Must offer `POST /v1/audio/transcriptions` with `response_format=vtt`. | Model name sent to the endpoint (default `whisper-1`). |
| whisper.cpp | `whisper-cli` on `PATH` and a `ggml-*.bin` model. | Absolute path to a ggml file, or a name such as `base` (looks for `ggml-base.bin`). |
| mlx-whisper | `mlx_whisper` on `PATH`. | Model repository name, optional. |
| openai-whisper | `whisper` on `PATH`. | Model name, default `turbo`. |

ggml models are searched in `$WHISPER_MODEL_DIR`, `~/.cache/whisper.cpp`,
`~/.cache/whisper`, `~/models`, and the Homebrew `share/whisper-cpp` folders.

Without any backend, videos that have subtitles still work. A video without
subtitles fails with a message that says what to install.

The whisper.cpp and openai-whisper command lines are covered by tests with
stand-in binaries. mlx-whisper and the endpoint backend follow their documented
interfaces but were not run against a real installation.

## 4. Start the companion

```bash
npm run companion
```

It prints the address, the library folder and the pairing token. Keep it running
while you use the extension.

| Setting | How |
| --- | --- |
| Port | `npm run companion -- --port 47700` or `DENOTE_WEB_PORT`. Set the same port in the extension. |
| Print the token again | `npm run companion -- token` |
| Config location | `~/.config/denote-web` (`$XDG_CONFIG_HOME/denote-web`), or `$DENOTE_WEB_HOME`. Holds `config.json`, `token` and `rates.json` (how long past requests took, for time estimates), readable only by you. |

## 5. Connect Denote

In the extension's **Settings**:

- **Vault folder**: the absolute path of the folder you open in Denote.
  Notes go in its `denote-web` folder, under `youtube`, `pages` (web pages
  and PDFs) and `read-later` (the queue, when you save it).

With no vault set, notes are kept in `<config location>/library`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Companion offline" | Start `npm run companion`. Check the port in Settings. |
| "Missing or wrong pairing token" | Paste the token again (`npm run companion -- token`). |
| The panel says "Open a video, page or PDF" | The tab is a browser page (`chrome://`, the Web Store). |
| The panel says "Open a video" | YouTube pages always use video mode; open a video (`/watch`, `/shorts`, `/live`, `youtu.be`). |
| "Allow Denote to read pages" | Chrome hides other sites' addresses until you allow it. Press **Allow reading pages**. |
| A local PDF fails to open | Turn on **Allow access to file URLs** for Denote Web in `chrome://extensions`. |
| Read later says "Chrome hides this tab's address" | Press **Allow reading pages**. Browser pages (`chrome://`, the Web Store) stay hidden and cannot be added. |
| "The queue is full" | The read-later queue holds 500 pages. Press **Clear read**, or remove some. |
| "This PDF has no text layer" | The PDF is a scan. Run OCR on it first (for example `ocrmypdf`). |
| "No local model found" | Start Ollama or another endpoint, or set a `.gguf` path. Run `npm run doctor`. |
| "Claude Code is not installed" (or Codex, Gemini) | Install the CLI so the companion's `PATH` finds it, sign in once, then restart the companion. |
| "Anthropic rejected the credentials" | Run `ant auth login` or export `ANTHROPIC_API_KEY`, then restart the companion. |
| YouTube answers 429 or asks to sign in | YouTube is rate limiting `yt-dlp`. Try again later and update `yt-dlp`. |
| "did not answer within 30 minutes" | One model request took too long. Use a faster model, or lower **Characters per request** so each request is smaller. |
| "Request to http://... failed" | The model server stopped or dropped the connection. The message says which; check that server's log. |
| The summary ignores the end of a long video or page | Lower **Characters per request** so the content is condensed in parts. |
