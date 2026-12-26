# Publishing to the Chrome Web Store

How to ship a release of the extension. The companion is not distributed by the
store; users still install it from this repository ([install](install.md)).

## 1. One-time setup

1. Register a developer account in the
   [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and pay the one-time registration fee
   ([registration](https://developer.chrome.com/docs/webstore/register)).
   Prefer a group publisher for denote-io over a personal account, so more than
   one maintainer can publish.
2. Publish the [privacy policy](privacy.md) on the Denote site at
   <https://denote.synctune.it/privacy>; that is the URL the store listing links to. `docs/privacy.md` is
   the source text: when it changes, update the site page too, and the other way
   round.

## 2. Build the package

1. Set the new version in **both** `package.json` and `public/manifest.json`.
   The store needs a higher version than the one it has, made of 1 to 4 numbers
   (`0.2.0`, not `0.2.0-beta`).
2. Run:

   ```bash
   npm run package
   ```

   It builds, checks the build and writes `release/denote-web-<version>.zip`.
   It stops with a list of problems when:
   - the two versions differ or are not a valid store version;
   - a file the manifest names (icons, service worker, options page) is missing;
   - the build holds source maps or hidden files.

   The zip is reproducible: the same build gives the same bytes. CI attaches it
   to every run as the `denote-web-extension` artifact.
3. Before uploading, load `dist/` unpacked ([install](install.md)) and try a
   video, a page, a PDF and the read-later queue.

## 3. Store listing

First upload only: **Items → New item**, then upload the zip. Fill in:

| Field | Value |
| --- | --- |
| Description | What it does, and that it needs the companion from this repository to run. Link the [install guide](install.md). |
| Category | Productivity / Tools |
| Language | English |
| Icon | `public/icons/icon-128.png` |
| Screenshots | At least one, 1280x800 or 640x400: the panel on a video, on a page and the Library. |

## 4. Privacy tab

The dashboard asks for these. They must match the extension's behavior and the
[privacy policy](privacy.md).

**Privacy policy URL:** <https://denote.synctune.it/privacy>

**Single purpose**

> Bring the YouTube video, web page or PDF open in the current tab into the
> user's Denote vault: summarize it into a Markdown note now, or keep it in a
> read-later queue that the user can save as a note.

**Permission justifications**

| Permission | Justification |
| --- | --- |
| `sidePanel` | The whole interface is a side panel next to the page. |
| `storage` | Keeps the user's settings, templates and read-later queue on this computer, and the running job while the panel is closed. |
| `scripting` | When the user presses Summarize on a page, reads that tab's HTML once to extract the article text. Nothing stays injected. |
| `https://www.youtube.com/*`, `https://m.youtube.com/*`, `https://music.youtube.com/*` | Reads the open video's title and channel from YouTube's oEmbed endpoint. |
| `http://127.0.0.1/*` | Talks to the companion, the user's local service that transcribes and writes notes. |
| Optional `https://*/*`, `http://*/*`, `file:///*` | Asked at runtime, only when the user wants to summarize a page or PDF or add it to the read-later queue; needed to read the tab the user chose, whose address Chrome hides from the extension until then. |

**Remote code:** No. All code, including the pdf.js worker, is in the package.

**Data use:** declare **Website content** (the page, PDF or transcript text,
sent to the local companion and, only when the user picks a cloud model, to that
provider) and **Web history** (the read-later queue: the address, title and time
added of pages the user chose, kept in the extension's local storage and sent to
the local companion only when the user saves the queue to the vault). Data kept
only on the user's device is disclosed too
([User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)).
Certify that data is not sold, not used for unrelated purposes and not used for
creditworthiness.

Broad host access makes review take longer. Leaving it optional, asked only
when needed, is what the policies expect.

## 5. Submit

1. Under **Distribution**, start with **Unlisted** to test the store build with a
   few people through its link, then switch to **Public**.
2. Press **Submit for review**. Review results arrive by email; a rejection
   names the policy to fix
   ([troubleshooting](https://developer.chrome.com/docs/webstore/troubleshooting)).
3. Tag the release in git with the same version.

## Updates

Repeat section 2 with a higher version, then **Package → Upload new package** on
the item and submit again. Users get the update automatically. Edit the privacy
tab only when permissions or data use change; a new permission can disable the
extension for users until they accept it.

References: [Publish in the Chrome Web Store](https://developer.chrome.com/docs/webstore/publish),
[Program policies](https://developer.chrome.com/docs/webstore/program-policies/policies),
[Best practices](https://developer.chrome.com/docs/webstore/best-practices).
