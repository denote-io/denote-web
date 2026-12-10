# Setup

## 1. Install the tools

`yt-dlp` is required. On macOS with Homebrew:

```bash
brew install yt-dlp ffmpeg
```

`ffmpeg` is needed only for the Whisper fallback.

## 2. Pick a local model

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

Long transcripts: a transcript longer than **Transcript characters per request**
(default 24000) is condensed part by part, then summarized from the condensed
notes. Lower the value for small models, raise it for models with a large
context window.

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
| Config location | `~/.config/denote-web` (`$XDG_CONFIG_HOME/denote-web`), or `$DENOTE_WEB_HOME`. Holds `config.json` and `token`, both readable only by you. |

## 5. Connect Denote

In the extension's **Settings**:

- **Vault folder**: the absolute path of the folder you open in Denote.
- **Folder inside the vault**: where notes go, `YouTube` by default.

With no vault set, notes are kept in `<config location>/library`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Companion offline" | Start `npm run companion`. Check the port in Settings. |
| "Missing or wrong pairing token" | Paste the token again (`npm run companion -- token`). |
| The toolbar button is greyed out | It is enabled only on YouTube video pages (`/watch`, `/shorts`, `/live`). |
| "No local model found" | Start Ollama or another endpoint, or set a `.gguf` path. Run `npm run doctor`. |
| YouTube answers 429 or asks to sign in | YouTube is rate limiting `yt-dlp`. Try again later and update `yt-dlp`. |
| The summary ignores the end of a long video | Lower **Transcript characters per request** so the transcript is condensed in parts. |
