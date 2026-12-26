# Install (developer mode)

Denote Web is not on the Chrome Web Store yet. Until it is, you load it into
Chrome yourself from a local build. It takes two parts: the extension, and the
companion, a small local service that runs `yt-dlp`, Whisper and the model and
writes notes to your vault.

Requirements are in the [README](../README.md#requirements). Model and Whisper
setup is in [setup](setup.md).

## 1. Get the code and build it

```bash
git clone https://github.com/denote-io/denote-web.git
```

```bash
cd denote-web
```

```bash
npm ci
```

```bash
npm run build
```

The extension is now in `dist/`.

## 2. Start the companion

```bash
npm run companion
```

Keep this terminal open while you use the extension. The companion prints its
address and a **pairing token**; copy the token. Print it again later with
`npm run companion -- token`.

## 3. Load the extension in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Choose **Load unpacked** and select the `dist` folder from step 1.
4. Optional: pin **Denote Web** from the puzzle-piece menu so its button stays
   in the toolbar.
5. Optional, for PDFs on your disk: open the extension's **Details** and turn on
   **Allow access to file URLs**.

## 4. Connect

1. Click the Denote Web button on any tab. The side panel opens.
2. Open **Settings**, paste the pairing token and choose **Save and connect**.
3. Set **Vault folder** to the folder you open in Denote.
4. Pick the model **Provider** ([setup](setup.md#2-pick-a-model)).
5. Open a YouTube video, a web page or a PDF and press **Summarize**.

Run `npm run doctor` to see which tools and models the companion found.

## Update

```bash
git pull
```

```bash
npm ci
```

```bash
npm run build
```

Then press the reload arrow on the Denote Web card in `chrome://extensions`, and
restart the companion. Settings, templates, the read-later queue and notes are
kept.

While working on the code, `npm run dev` rebuilds `dist/` on every change; you
still reload the extension card to pick up the new build.

## Uninstall

1. Remove Denote Web in `chrome://extensions`. This deletes its settings,
   templates and read-later queue.
2. Stop the companion and delete its config folder, `~/.config/denote-web`
   (or `$XDG_CONFIG_HOME/denote-web`, or `$DENOTE_WEB_HOME`).
3. Notes in your vault are yours and stay where they are.

## Notes

- Chrome may show "Disable developer mode extensions" at startup. Choose
  **Keep**; this is normal for unpacked extensions.
- Moving or deleting the `dist` folder breaks the installed extension. Keep the
  clone where it is, or load it again from the new place.
- Each unpacked folder gets its own extension ID. The companion accepts any
  Chrome extension that has the pairing token, so nothing needs changing when
  the ID changes.
