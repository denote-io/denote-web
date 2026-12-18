# Privacy policy

Published at <https://denote.synctune.it/privacy>. This file is its source text; keep both the same.

Denote Web is a Chrome extension with a local companion service. It has no
servers of its own, no accounts, no analytics and no ads. It does not sell or
share data.

## What it handles

| Data | When | Where it goes |
| --- | --- | --- |
| Settings and templates | You save them. | Chrome's local extension storage on your computer. |
| Pairing token | You paste it. | Chrome's local extension storage; it lets the extension talk to the companion. |
| Address and title of the current tab | The panel is open. | Stays in the panel. |
| Video title and channel | You open a YouTube video. | Requested from YouTube's public oEmbed endpoint. |
| Page or PDF text | You press Summarize. | Read from the tab, sent to the companion on `127.0.0.1`. |
| Transcript | You summarize a video. | The companion downloads subtitles with `yt-dlp` from YouTube, or transcribes the audio with the Whisper backend you set up. |
| Summary and note | A summary finishes. | A Markdown file in the vault folder you chose, on your computer. |

## Model providers

With a local model (the default), text and summaries do not leave your
computer.

If you choose a cloud provider in Settings (Claude Code, Codex, Gemini CLI, the
Anthropic API or a hosted OpenAI-compatible API), the text to summarize and your
template are sent to that provider under your account with them, and their
privacy policy applies. The settings say so next to the provider.

## Permissions

The extension reads a page or PDF only when you press Summarize on it. Access
to sites other than YouTube is optional and asked for the first time you need
it; you can remove it in `chrome://extensions`.

## Limited use

Denote Web's use of information received from Google APIs adheres to the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies),
including the Limited Use requirements.

## Deleting data

Removing the extension deletes its settings. Deleting `~/.config/denote-web`
removes the companion's configuration. Notes are ordinary files in your vault;
delete them as you would any file.

## Contact

Open an issue at https://github.com/denote-io/denote-web/issues.
