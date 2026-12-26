# Architecture

```
YouTube tab ──► side panel (React) ──► companion on 127.0.0.1 ──► yt-dlp, Whisper (videos)
page / PDF tab ─► │ Readability, pdf.js     │                ──► model: local endpoint,
                  │ chrome.storage          │                    subscription CLI or API
                  │ (templates, token,      └──► Markdown note in the Denote vault
                  │  read-later queue)
```

## Why a companion

A Manifest V3 extension cannot start programs or write outside the browser's
sandbox. `yt-dlp`, Whisper and vault writes therefore live in a local Node
service. The extension needs `sidePanel`, `storage` and `scripting`, host access
to YouTube and `127.0.0.1`, and optional access to other sites, asked for once
when you first summarize a page or PDF or add one to the read-later queue.

Pages and PDFs are read in the extension, not by the companion: the tab already
holds the rendered page, and the browser's cookies reach pages and PDFs behind a
sign-in that a separate process could not open.

The model is also called from the companion, not from the extension. That keeps
one place for long-running work, and avoids the cross-origin rules local model
servers apply to browser origins.

## Layout

| Path | Role |
| --- | --- |
| `src/background.ts` | Opens the side panel from the toolbar button on every tab. |
| `src/panel` | React interface: Summarize (video or document form), Read later, Library, Settings. |
| `src/lib` | Extension settings, read-later queue, companion client, video lookup, page and PDF reading, `denote:///` links. |
| `shared` | Types, YouTube URL parsing, supported languages and template logic used by both sides. |
| `companion/src` | Local service: HTTP API, job pipeline, yt-dlp, Whisper, model clients (`llm.ts` local, `llm-cloud.ts` CLIs and Anthropic), notes, the read-later note, library. |
| `scripts` | Icon generator and the store packager (`package-extension.ts`: checks the build, writes a reproducible zip with no dependencies). |
| `tests/e2e` | Playwright test of the built extension with a fake `yt-dlp`, a mock model and mock pages. |

## Extension

- **Active source.** The panel follows the active tab (`useActiveSource.ts`): a
  YouTube video, an `http`, `https` or `file` page, or nothing usable. Any
  YouTube page stays in video mode: one without a video asks for one instead of
  offering a page summary. For a
  video it asks YouTube's public oEmbed endpoint for title and channel. Until
  site access is granted Chrome hides other tabs' addresses, so the panel shows
  **Allow reading pages** instead.
- **Pages.** On **Summarize page** the panel asks for the tab's origin (a no-op
  once granted), injects one function with `chrome.scripting` that returns the
  page's HTML and content type, and runs Mozilla Readability on it in the panel.
  Blocks become paragraphs, headings stay Markdown headings. No content script
  stays in the page.
- **PDFs.** A tab whose URL ends in `.pdf`, or whose document type is
  `application/pdf`, is downloaded with the browser's cookies and read with
  pdf.js (worker bundled with the extension, `isEvalSupported: false`). A PDF
  without a text layer fails with a hint to run OCR.
- **Templates** live in `chrome.storage.local`. `resolveTemplate` applies the
  precedence: one-off choice, channel or site default, global default. The key
  is the channel URL for videos and the site origin for pages and PDFs,
  lower-cased, without a trailing slash.
- **Read later.** The queue (`src/lib/read-later.ts`) is one array under the
  `readLater` key of `chrome.storage.local`: `{ url, title, kind, addedAt,
  read }` per page, at most 500. A page is identified by its address without the
  fragment (kept when it is a `#/` or `#!/` route), and a YouTube video by its
  canonical watch URL, so the same page is stored once. Like the settings, the
  stored value has no schema version: it is sanitized on every read, which drops
  entries it does not understand. Changes are read-modify-write steps run one
  after another, and every open panel follows `chrome.storage.onChanged`. The
  queue never leaves the browser, except through **Save queue to vault**.
- **Rendering.** Summaries are rendered by a small Markdown-to-React renderer
  (`Markdown.tsx`). Model output is never inserted as HTML, and only `http(s)`
  and `denote:///` links become links.
- **Look.** Colors, type scale, radii and motion follow Denote's design system:
  graphite surfaces, one moss accent, one-pixel dividers, state motion only,
  dark by default with a full light theme.

## Companion API

All routes except `/health` need `Authorization: Bearer <token>`.

| Route | Purpose |
| --- | --- |
| `GET /health` | Liveness and API version. |
| `GET /status` | Tool, Whisper and model availability, library path. |
| `GET /config`, `PUT /config` | Read or update vault, model and Whisper settings. Updates are validated and merged. |
| `POST /jobs` | Start a job. Video: `{ kind: "video", videoId, prompt, templateName, language, summaryLanguage, saveToVault, includeTranscript }`, `language` being the transcript language. Page or PDF: `{ kind: "document", document: { kind, url, title, site, siteUrl, author, published, language }, text, prompt, templateName, summaryLanguage, saveToVault, includeTranscript }`, text up to 2 million characters. Returns a snapshot. |
| `GET /jobs/:id` | Poll progress: four steps (metadata, transcript, summary, save) the result, `startedAt`, `finishedAt` and `estimatedTotalMs` (null when unknown). |
| `DELETE /jobs/:id` | Cancel. Running child processes and model requests are aborted. |
| `GET /library?q=&videoId=&url=&kind=` | Search saved notes; `kind` is `video`, `page` or `pdf`. |
| `GET /library/note?path=` | Read one note. |
| `POST /library/read-later` | Write the read-later queue as a checklist note: `{ items: [{ url, title, kind, addedAt, read }] }`, 1 to 500 items. Returns `{ notePath }`. |

## Job pipeline

1. `yt-dlp --dump-single-json` reads metadata and the list of subtitle tracks.
2. The model endpoint is resolved before any download, so a missing model fails
   fast.
3. Track choice: human subtitles in the requested or original language, then any
   human track, then auto captions in the original language. Auto-translated
   captions are used only when you ask for that language.
4. No usable track, or the download fails: audio is extracted to 16 kHz mono WAV
   and passed to Whisper.
5. The template is filled and sent to the model. `{{language}}` becomes the
   English name of the summary language (`shared/languages.ts`), or of the
   transcript language when the summary follows the video. Oversized transcripts are
   condensed in parts first.
6. The note is written with an exclusive create, so existing files are never
   replaced. `saveToVault: false` skips this step, and `includeTranscript: false`
   leaves the transcript or page text out of the note.

Requests to local and OpenAI-compatible models and to a transcription endpoint
go through `postLong` (`http.ts`), not `fetch`: Node's `fetch` fails with "fetch
failed" when response headers take more than 5 minutes, and a model that does
not stream sends them only once the whole answer is ready. The limit is 30
minutes per model request and 3 hours per transcription.

Time estimates come from `rates.ts`: each model request and Whisper run records
its size and duration (the last 12 per model, in `rates.json` beside the
config). A line fitted through them gives the time of each request left. Local
reasoning models spend most of a request thinking, whatever the length of the
text, so every request has a fixed cost, and size is ignored when the
measurements show no link to it.

Each job works in its own temporary folder, removed when the job ends, whatever
the outcome.

## Note format

```markdown
---
title: "Video title"
source: denote-web
url: https://www.youtube.com/watch?v=VIDEO_ID
video_id: VIDEO_ID
channel: "Channel"
channel_url: https://www.youtube.com/@channel
published: 2026-01-02
duration: "12:34"
language: it
summary_language: en
transcript_source: subtitles
template: "Key points"
model: "llama3.2"
created: 2026-03-04T05:06:07.000Z
tags: [youtube, denote-web]
---

# Video title

[Watch on YouTube](...) · Channel · 12:34 #youtube

## Summary
...
## Transcript

[0:00](...&t=0s) First paragraph of the transcript ...
```

Pages and PDFs use the same frontmatter idea with `kind: page` or `kind: pdf`,
`url`, `site`, `author`, `published`, `words`, `language` (from the page),
`summary_language`, `template`, `model`, `created` and `tags: [web, denote-web]`
or `[pdf, denote-web]`. The body has `## Summary`, then `## Page text` or
`## Text`. Video notes carry `kind: video`; older video notes without `kind`
are still recognized by `video_id`.

The read-later queue is saved as `read-later/read-later-<date>.md`, with
`kind: read-later`, the `unread` and `read` counts, `created` and
`tags: [read-later, denote-web]`. Its body lists the pages newest first, as
tasks under `## To read` (`- [ ] [Title](<url>) · Page · site · added <date>`)
and `## Read` (`- [x] ...`). It is written like any note, with an exclusive
create, so a second save on the same day becomes `...-2.md`. The library lists
`video`, `page` and `pdf` notes, so this one is not in it.

`language` is the transcript's language and `summary_language` the summary's.
`transcript_source` is `subtitles`, `auto-captions` or `whisper`. The library
lists only files whose frontmatter has `source: denote-web`, so your other notes
in the same folder are left alone.

## Security

- The server binds to `127.0.0.1`. Requests need the pairing token (compared in
  constant time), a `Host` header for the local address (blocks DNS rebinding),
  and either no `Origin` or a `chrome-extension://` origin.
- Programs are started without a shell and with fixed argument lists. The only
  user-controlled value passed to `yt-dlp` is a video id that matched
  `[A-Za-z0-9_-]{11}`; it is always expanded to a canonical watch URL.
- Transcripts and page text are untrusted. Subscription CLIs run with tools
  off (Claude Code `--tools ""` and `--safe-mode`) or read-only (Codex
  `--sandbox read-only`, Gemini `--approval-mode plan`) in an empty folder, so
  instructions hidden in a page cannot make them act.
- Document requests are validated: `http`, `https` or `file` URLs only, short
  metadata fields, text size capped; the job body limit is 12 MB, the queue's
  4 MB, other bodies 256 KB.
- Queue items are validated the same way. A page title is untrusted text: it is
  written as link text with its brackets escaped, and rendered as text in the
  panel.
- Note names are sanitized, and library reads resolve symlinks and must stay
  inside the library folder.
- Config and token files are created with mode `0600`.
