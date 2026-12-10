# Architecture

```
YouTube tab ──► side panel (React) ──► companion on 127.0.0.1 ──► yt-dlp
                 chrome.storage              │                ──► Whisper (fallback)
                 (templates, token)          │                ──► local model
                                             └──► Markdown note in the Denote vault
```

## Why a companion

A Manifest V3 extension cannot start programs or write outside the browser's
sandbox. `yt-dlp`, Whisper and vault writes therefore live in a local Node
service. The extension stays a thin interface and needs few permissions:
`sidePanel`, `storage`, and host access to YouTube and `127.0.0.1`.

The model is also called from the companion, not from the extension. That keeps
one place for long-running work, and avoids the cross-origin rules local model
servers apply to browser origins.

## Layout

| Path | Role |
| --- | --- |
| `src/background.ts` | Enables the side panel and toolbar button only on YouTube video tabs. |
| `src/panel` | React interface: Summarize, Library, Settings. |
| `src/lib` | Extension settings, companion client, video lookup, `denote:///` links. |
| `shared` | Types, YouTube URL parsing, supported languages and template logic used by both sides. |
| `companion/src` | Local service: HTTP API, job pipeline, yt-dlp, Whisper, model clients, notes, library. |
| `tests/e2e` | Playwright test of the built extension with a fake `yt-dlp` and mock model. |

## Extension

- **YouTube only.** The background worker disables the panel and action
  globally and enables them per tab when the URL is a video
  (`shared/youtube.ts`). YouTube navigates without page loads, so it reacts to
  URL changes.
- **Current video.** The panel reads the active tab's URL and asks YouTube's
  public oEmbed endpoint for title and channel. No content script is injected.
- **Templates** live in `chrome.storage.local`. `resolveTemplate` applies the
  precedence: one-off choice, channel default, global default. The channel key
  is the channel URL, lower-cased, without a trailing slash.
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
| `POST /jobs` | Start a job: `{ videoId, prompt, templateName, language, summaryLanguage, saveToVault }`. `language` is the transcript language. Returns a snapshot. |
| `GET /jobs/:id` | Poll progress: four steps (metadata, transcript, summary, save) and the result. |
| `DELETE /jobs/:id` | Cancel. Running child processes and model requests are aborted. |
| `GET /library?q=&videoId=` | Search saved notes. |
| `GET /library/note?path=` | Read one note. |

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
   replaced.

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
- Note names are sanitized, and library reads resolve symlinks and must stay
  inside the library folder.
- Config and token files are created with mode `0600`.
