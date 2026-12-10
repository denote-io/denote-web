# denote-web

A Google Chrome extension that turns the YouTube video you are watching into a
transcript and a summary, generated on your own computer and saved as Markdown
in your [Denote](https://github.com/denote-io/denote) vault.

Nothing is sent to a hosted AI service. Subtitles come from `yt-dlp`, missing
subtitles are transcribed by a local Whisper, and the summary is written by a
local model (Ollama, llama.cpp, LM Studio, or a `.gguf` file you already have).

## How it works

| Step | Tool | What happens |
| --- | --- | --- |
| 1. Extract | `yt-dlp` | Reads the current video and downloads its subtitles (human ones first, then auto captions in the original language). |
| 2. Transcribe | Whisper | Only when the video has no subtitles: downloads the audio and transcribes it locally. |
| 3. Summarize | Ollama + Llama, or any local model | Fills your template with the transcript and asks the local model for key points, insights and takeaways. |
| Result | Denote vault | One Markdown note per video with frontmatter, summary and a timestamped transcript, searchable from the extension and from Denote. |

The extension has two parts:

- **The extension** (side panel): the interface. It is enabled only on YouTube
  video pages.
- **The companion** (`npm run companion`): a small local service bound to
  `127.0.0.1`. A browser extension cannot run `yt-dlp`, Whisper or read your
  vault, so the companion does that work. It accepts requests only from the
  extension, and only with the pairing token.

## Requirements

- Google Chrome 120 or newer
- Node.js 24.15 or newer (26 recommended, see `.node-version`)
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp)
- A local model endpoint: [Ollama](https://ollama.com), a llama.cpp
  `llama-server`, LM Studio, or a `.gguf` file plus `llama-server`
- Optional, for videos without subtitles: `ffmpeg` and one Whisper backend
  (whisper.cpp, mlx-whisper, openai-whisper, or an OpenAI-compatible
  transcription endpoint)

## Quick start

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run companion
```

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load
   unpacked** and select the `dist` folder.
2. Open a YouTube video and click the extension button. The side panel opens.
3. In **Settings**, paste the pairing token printed by the companion and choose
   **Save and connect**.
4. Still in **Settings**, set **Vault folder** to the folder you open in Denote.
   Notes go to `<vault>/YouTube/<channel>/<title> [<video id>].md`.
5. Back in **Summarize**, pick a template and choose **Summarize video**.

Check what the companion found on your machine at any time:

```bash
npm run doctor
```

More detail, including model and Whisper setup: [docs/setup.md](docs/setup.md).

## Templates

A template is the prompt sent to the local model. Placeholders:
`{{transcript}}`, `{{title}}`, `{{channel}}`, `{{language}}` (the summary
language, for example "Italian"), `{{url}}`.

Which template is used, in order:

1. The one you pick in the panel before starting (just this time).
2. The channel default, if the video's channel has one.
3. The global default.

Manage templates, the global default and per-channel defaults in **Settings**.
In the panel, **Always use for this channel** sets a channel default in one
click.

## Languages

| Setting | Choices | Default |
| --- | --- | --- |
| Summary language | English, Italian, Same as the video | English |
| Transcript language | Same as the video, English, Italian | Same as the video |

Set the defaults in **Settings**, or change them in the panel for one video. An
Italian video therefore keeps its Italian transcript and gets an English summary
by default; choose Italian (or **Same as the video**) to read the summary in
Italian. The summary language reaches the model through the `{{language}}`
placeholder, and is added automatically to a template that does not use it.

Choosing a transcript language other than the video's own asks YouTube for its
translated captions. When a video has no subtitles, Whisper is told the video's
language instead of guessing it.

## Library

The **Library** tab searches titles, channels, summaries and full transcripts of
every note the extension saved. **Open in Denote** opens the note in the desktop
app through a `denote:///` link. Because notes are plain Markdown inside your
vault, Denote's own search, tags (`#youtube`) and links work on them too.

Notes are never overwritten: summarizing the same video again creates
`... (2).md`, so your edits are safe.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Rebuild `dist` on change (reload the extension in Chrome). |
| `npm run build` | Typecheck and build the extension into `dist`. |
| `npm test` | Unit and integration tests (Vitest). |
| `npm run test:e2e` | Builds, then loads the extension in Playwright's Chromium against the real companion, a fake `yt-dlp` and a mock model. Run `npx playwright install chromium` once first. |
| `npm run companion` | Start the companion. `-- --port <n>` changes the port. |
| `npm run doctor` | Report which local tools and models are available. |
| `npm run icons` | Regenerate the PNG icons. |

Stack: TypeScript, React 19, Vite 8, Vitest, Playwright. The companion is
dependency-free TypeScript run directly by Node.

Design and security notes: [docs/architecture.md](docs/architecture.md).

## Privacy

- The companion listens on `127.0.0.1` only and requires the pairing token.
- Requests from web pages are refused (Origin and Host checks).
- Your transcript and summary go only to the local model endpoint you
  configured. If you point the endpoint at a remote server, they go there.
- `yt-dlp` contacts YouTube to read the video, as your browser does.

## License

[MIT](LICENSE)
