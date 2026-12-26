# denote-web

A Google Chrome extension that summarizes the YouTube video, web page or PDF
you are looking at and saves the summary as Markdown in your
[Denote](https://github.com/denote-io/denote) vault. It also keeps a
[read-later queue](#read-later) of tabs for when you have no time now.

By default everything runs on your computer: subtitles come from `yt-dlp`,
missing subtitles are transcribed by a local Whisper, and the summary is written
by a local model (Ollama, llama.cpp, LM Studio, or a `.gguf` file you already
have). If you prefer, the summary can come from your Claude, ChatGPT or Gemini
subscription through its official CLI, or from the Anthropic API.

## How it works

| Source | Read by | Then |
| --- | --- | --- |
| YouTube video | `yt-dlp` downloads subtitles (human first, then auto captions); Whisper transcribes when there are none. | The model fills your template with the transcript. |
| Web page | The extension reads the open tab in reader mode (Mozilla Readability), so menus, ads and footers are dropped. | Same, with the page text. |
| PDF | The extension downloads the PDF the tab shows and extracts its text with pdf.js. | Same, with the PDF text. |

Each summary becomes one note in the vault, searchable from the extension and
from Denote:

| Source | Note |
| --- | --- |
| Video | `<vault>/denote-web/youtube/<channel>/<title>-<video id>.md`, summary and timestamped transcript |
| Page | `<vault>/denote-web/pages/<host>/<page path>-<title>.md`, summary and page text |
| PDF | Same as a page, summary and PDF text |

`<vault>` is **Vault folder** in Settings. Folder names never contain spaces or
capital letters: `<channel>` is the channel's handle and name, such as
`mockbaker-mock-bakery`, or just one when they are the same. Each subdomain is its
own `<host>`. Titles and paths are lowercase with dashes. A page
without a title ends in `summary` instead.

Notes saved by earlier versions stay where they are, in `Denote Web`. Move them
into `denote-web` to see them in the library.

The project has two parts:

- **The extension** (side panel): the interface. The toolbar button opens it on
  any tab, and it shows the form that fits the tab: video, page or PDF.
- **The companion** (`npm run companion`): a small local service bound to
  `127.0.0.1`. A browser extension cannot run `yt-dlp`, Whisper or a model CLI,
  or write to your vault, so the companion does that work. It accepts requests
  only from the extension, and only with the pairing token.

## Requirements

- Google Chrome 120 or newer
- Node.js 24.15 or newer (26 recommended, see `.node-version`)
- One model, any of:
  - local: [Ollama](https://ollama.com), a llama.cpp `llama-server`, LM Studio,
    or a `.gguf` file plus `llama-server`
  - subscription: [Claude Code](https://code.claude.com) (Claude Pro or Max),
    [Codex CLI](https://github.com/openai/codex) (ChatGPT Plus or Pro) or
    [Gemini CLI](https://github.com/google-gemini/gemini-cli), installed and
    signed in once in a terminal
  - API: Anthropic (`ant auth login` or `ANTHROPIC_API_KEY`), or any
    OpenAI-compatible API with `OPENAI_API_KEY`
- For videos: [`yt-dlp`](https://github.com/yt-dlp/yt-dlp); for videos without
  subtitles, `ffmpeg` and one Whisper backend (whisper.cpp, mlx-whisper,
  openai-whisper, or an OpenAI-compatible transcription endpoint)

## Quick start

Not on the Chrome Web Store yet: install it in developer mode. Step by step,
with updating and uninstalling: [docs/install.md](docs/install.md).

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
2. Click the extension button on any tab. The side panel opens.
3. In **Settings**, paste the pairing token printed by the companion and choose
   **Save and connect**.
4. Still in **Settings**, set **Vault folder** to the folder you open in Denote,
   and pick the model **Provider**.
5. Open a video, page or PDF. In **Summarize**, pick a template and press
   **Summarize video**, **Summarize page** or **Summarize PDF**.

Pages and PDFs need permission to read sites. The panel asks once with **Allow
reading pages**; Denote still reads a tab only when you press Summarize. For
PDFs on your disk, also turn on **Allow access to file URLs** for Denote Web in
`chrome://extensions`.

Check what the companion found on your machine at any time:

```bash
npm run doctor
```

More detail, including model and Whisper setup: [docs/setup.md](docs/setup.md).

## Models

| Provider | Where the text goes | Cost |
| --- | --- | --- |
| Auto-detect, Ollama, OpenAI-compatible endpoint on `127.0.0.1` | Nowhere, it stays on this computer | Free |
| Claude Code CLI, Codex CLI, Gemini CLI | The provider, through its official CLI signed in with your account | Your subscription's usage limits |
| Anthropic API | Anthropic | Per token |
| OpenAI-compatible endpoint on another host | That service | Per its pricing |

**Auto-detect** only looks for local models; a cloud model is used only when you
pick it. The subscription CLIs run headless in an empty temporary folder with
their tools off (Claude Code) or read-only (Codex, Gemini), because a page or
transcript is untrusted text. For the Claude CLI the companion removes
`ANTHROPIC_API_KEY` from its environment, so it uses your subscription and not
an API key.

Why the official CLIs and not a library such as pi-ai that reuses subscription
sign-ins: Anthropic's terms allow Claude Pro and Max sign-ins only in Claude
Code and claude.ai, so a third-party client using them risks the account. The
CLIs are the supported way to use a subscription from scripts, and they need no
extra dependency.

## Progress and time

While a summary runs, the panel shows the time elapsed since you pressed
Summarize and the estimated total, then the total time it took. The estimate
comes from earlier runs with the same model on this computer, so the first run
shows only the elapsed time until one model request has finished.

## Templates

A template is the prompt sent to the model. Placeholders:
`{{transcript}}` (transcript or page text), `{{source}}` ("YouTube video", "web
page" or "PDF"), `{{title}}`, `{{channel}}` (channel, author or site),
`{{language}}` (the summary language, for example "Italian"), `{{url}}`.

Which template is used, in order:

1. The one you pick in the panel before starting (just this time).
2. The channel default (videos) or site default (pages and PDFs).
3. The global default.

Manage templates and defaults in **Settings**. In the panel, **Always use for
...** sets a channel or site default in one click.

## Languages

| Setting | Choices | Default |
| --- | --- | --- |
| Summary language | English, Italian, Same as the source | English |
| Transcript language (videos) | Same as the video, English, Italian | Same as the video |

Set the defaults in **Settings**, or change them in the panel for one summary.
An Italian video or article therefore gets an English summary by default; choose
Italian (or **Same as the ...**) to read it in Italian. The summary language
reaches the model through the `{{language}}` placeholder, and is added
automatically to a template that does not use it.

Choosing a transcript language other than the video's own asks YouTube for its
translated captions. When a video has no subtitles, Whisper is told the video's
language instead of guessing it.

## Library

The **Library** tab searches titles, channels, sites, summaries, transcripts and
page text of every note the extension saved, and filters by videos, pages or
PDFs. **Open in Denote** opens the note in the desktop app through a
`denote:///` link. Because notes are plain Markdown inside your vault, Denote's
own search, tags (`#youtube`, `#web`, `#pdf`) and links work on them too.

Two checkboxes in the panel decide what is saved; their defaults are in
**Settings**:

| Checkbox | Off means |
| --- | --- |
| **Save note to library** | One-shot summary: it is shown in the panel and no note is written. |
| **Include the transcript in the note** (or page text, PDF text) | The note holds only the summary. The library can then no longer find it by words of the transcript. |

Notes are never overwritten: summarizing the same source again creates
`...-2.md`, so your edits are safe.

## Read later

The **Read later** tab keeps a queue of pages for when you have time. **Add to
read later** stores the video, page or PDF open in the current tab: its address,
title, kind and the time you added it. A page is kept once: every link to the
same YouTube video counts as that video, and a link to a place inside a page
(`...#section`) counts as that page.

| In the queue | What it does |
| --- | --- |
| Title | Opens the page in a new tab and marks it read. |
| Checkbox | Marks the page read or unread. Unread pages come first, newest first. |
| **Summarize** | Opens the page unless it is the current tab, marks it read and shows the **Summarize** form for it. The summary starts when you press the button there. |
| **Remove** | Takes the page out of the queue. |
| **Clear read** | Removes every read page. |
| **Save queue to vault** | Writes the queue as a checklist note, `<vault>/denote-web/read-later/read-later-<date>.md`. |

The queue holds up to 500 pages and lives in Chrome's storage for this
extension, on this computer. It reaches the companion, and your vault, only when
you press **Save queue to vault**.

The saved note is a copy of the queue at that moment: pages to read are `- [ ]`
tasks, read ones are `- [x]`. Ticking a task in Denote does not change the queue
in Chrome. Saving again on the same day writes `...-2.md` and leaves the first
note as it is. The Library tab lists summaries only; find this note in Denote,
also by its `#read-later` tag.

Chrome shows the extension a tab's address only on sites it may read. Pages
other than YouTube videos therefore need **Allow reading pages** first, the same
permission summaries use. Chrome's own pages (`chrome://`, the Web Store) and
YouTube pages without a video cannot be added.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Rebuild `dist` on change (reload the extension in Chrome). |
| `npm run build` | Typecheck and build the extension into `dist`. |
| `npm test` | Unit and integration tests (Vitest). |
| `npm run test:e2e` | Builds, then loads the extension in Playwright's Chromium against the real companion, a fake `yt-dlp`, a mock model and mock pages. Run `npx playwright install chromium` once first. |
| `npm run companion` | Start the companion. `-- --port <n>` changes the port. |
| `npm run doctor` | Report which tools and which model are available. |
| `npm run icons` | Regenerate the PNG icons. |
| `npm run package` | Build, check and zip the extension for the Chrome Web Store into `release/`. See [docs/publishing.md](docs/publishing.md). |

Stack: TypeScript, React 19, Vite 8, Vitest, Playwright, Mozilla Readability,
pdf.js. The companion is TypeScript run directly by Node; its only dependency
is the Anthropic SDK, used for the Anthropic API provider.

Design and security notes: [docs/architecture.md](docs/architecture.md).

## Privacy

- The companion listens on `127.0.0.1` only and requires the pairing token.
- Requests from web pages are refused (Origin and Host checks).
- With a local model, transcripts, page text and summaries stay on this
  computer. With a subscription CLI or an API, they go to that provider; the
  settings say so next to the provider.
- `yt-dlp` contacts YouTube to read the video, as your browser does. PDFs are
  downloaded by the extension with your browser's cookies, like opening them.
- The read-later queue (address, title, kind, time added and read state of the
  pages you add) stays in Chrome's storage for this extension. It reaches the
  companion only when you press **Save queue to vault**, which writes it as a
  note in your vault. Nothing else receives it.

Full policy: <https://denote.synctune.it/privacy> (source: [docs/privacy.md](docs/privacy.md)).

## License

[MIT](LICENSE)
