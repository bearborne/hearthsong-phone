# Hearthsong on the iPhone

The phone side of Hearthsong (plan: `PHONE_COMPANION_PLAN.md` in the Hearthsong folder). A plain web page with no
server and no sign-in: it opens the backup Hearthsong writes into Google Drive each time it closes
(`Drive\Hearthsong\Saved\Hearthsong backup.zip`) and keeps it on the phone, so it works offline.

Stage 3 (now): library + full song pages + lyrics and chords, read-only.
Next stages: listening copies and a player with following lyrics, slow + reverb, phone edits, pictures and audio.

## Files

- `index.html`, `style.css`, `app.js`: the page (library, song page, memo page).
- `unzip.js`: reads the zip with the browser's built-in decompression.
- `sw.js`: keeps the page on the phone for offline use. **Raise `VERSION` in it after changing any file.**
- `manifest.webmanifest`, `icons/`: for "Add to Home Screen".
- `fonts/`: Cormorant Garamond and Inter (credited in `CREDITS.md`).

## Trying it on the PC

From the Hearthsong folder, the Browser pane's `hearthsong-phone` entry in `.claude/launch.json` serves this folder at
http://localhost:8773. Tap Open and pick a `Hearthsong backup.zip`.

## Putting it on the phone (not done yet: waits for the user's OK)

1. A GitHub repository (e.g. `hearthsong-phone`) with GitHub Pages on, like the Tarot app. The page holds no songs:
   they only live in Drive and on the phone.
2. On the iPhone: open the page in Safari → Share → Add to Home Screen.
3. Open it from the Home Screen → Open → Drive → Hearthsong → Saved → `Hearthsong backup.zip`.
