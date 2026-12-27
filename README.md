# Hearthsong on the iPhone

The phone side of Hearthsong (plan: `PHONE_COMPANION_PLAN.md` in the Hearthsong folder). A plain web page with no
server and no sign-in: it opens the file Hearthsong writes into iCloud Drive each time it closes
(`iCloud Drive\Hearthsong\Hearthsong phone.zip`; the full backup in Google Drive opens too) and keeps it on the phone, so it works offline.

Stage 3: library + full song pages + lyrics and chords, read-only.
Stage 4: plays the listening copies (all in one zip, `Hearthsong songs.zip`, next to it; picked with Open),
with the lyrics lighting up along; Capo and Transpose for looking.
Stage 5: Speed with keep pitch, Reverb (made in code, no sound file), "Slowed + reverb"; not saved.
The song always plays straight from the player; only the echo is made beside it (iPhones go silent otherwise when slowed).
Stages 6–9 (now): Edit song pages and memos, add pictures and audio, Send changes (a zip saved into
iCloud Drive → Hearthsong → Changes; Hearthsong takes it in when it opens). Code in `edits.js`.

## Files

- `index.html`, `style.css`, `app.js`: the page (library, song page, memo page).
- `unzip.js`: reads zips with the browser's built-in decompression, and makes the changes zip.
- `edits.js`: phone edits, adding pictures and audio, Send changes, space used.
- `embers.js`: the Embers page (sentences without a song) and the tabs at the top.
- `sw.js`: keeps the page on the phone for offline use. **Raise `VERSION` in it after changing any file.**
- `manifest.webmanifest`, `icons/`: for "Add to Home Screen".
- `fonts/`: the desktop's own fonts (cut to Latin, .woff2; credited in `CREDITS.md`).

Look: "Candlelight", the desktop's night colours made plain (`theme.py` PARCHMENT, PAGE_NIGHT, PAGE_PALETTES): dark
ground, cream ink, one matte gold, thin rules; a song's page in its own colour, darkened. Library in List (songs fold open) or Grid (covers); the choice is kept. Covers come from the backup (`covers/<code>.png`,
`covers/song-<id>.png`, drawn by Hearthsong on close); older backups show a letter instead.

## Trying it on the PC

From the Hearthsong folder, the Browser pane's `hearthsong-phone` entry in `.claude/launch.json` serves this folder at
http://localhost:8773. Tap Open and pick a `Hearthsong backup.zip`.

## Putting it on the phone

1. It's online at https://bearborne.github.io/hearthsong-phone/ (repository bearborne/hearthsong-phone, GitHub Pages
   from main). Push only when the user says so. The page holds no songs: they only live in your own cloud and on the phone.
2. On the iPhone: open the page in Safari → Share → Add to Home Screen.
   The blur behind the clock (iOS 26 and later): the page must have no `apple-mobile-web-app-capable` or
   `-status-bar-style` tag (as Frameweave and Vistage), the window must not scroll (only `.scroller` does), and `.top` must stay
   one solid `background-color`, full width, at the very top (https://github.com/rexdotsh/ios-pwa-top-blur).
   An icon added before version 12 (2026-12-27) keeps the old setting: Send changes first, then delete the icon and add it again.
3. Open it from the Home Screen → Open → iCloud Drive → Hearthsong → `Hearthsong phone.zip`, and
   `Hearthsong songs.zip` next to it for playing (both can be picked at once).
