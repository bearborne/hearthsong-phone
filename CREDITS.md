# Credits

Everything in this page that someone else made.

## Fonts (`fonts/`, SIL Open Font License 1.1; each license is beside it as `OFL-*.txt`)

The same fonts the Hearthsong desktop app uses (`memo_player/fonts/`), cut down to Latin letters and made into
`.woff2` with fontTools (2026-12-20), so the page stays small. All from Google Fonts (https://github.com/google/fonts/tree/main/ofl).

- Cinzel Decorative (Natanael Gama): the wordmark. `OFL-cinzeldecorative.txt`.
- Alegreya and Alegreya SC (Juan Pablo del Peral, Huerta Tipográfica): small-capital labels and headings, small print, lengths. `OFL-alegreya*.txt`.
- Cormorant Garamond (Christian Thalmann, Catharsis Fonts): song and memo names. `OFL-cormorantgaramond.txt`.
- EB Garamond (Georg Duffner, Octavio Pardo): everything else. `OFL-ebgaramond.txt`.
- Metamorphous (James Grieshaber): lyrics and what's written on a song page. `OFL-metamorphous.txt`.
- Grenze Gotisch (Omnibus-Type): a song page's title. `OFL-grenzegotisch.txt`.
- Crimson Pro (Jacques Le Bailly): chords. `OFL-crimsonpro.txt`.

## Pictures

- Icons in the page (`app.js` ICONS, `index.html`): Hearthsong's own line icons (`memo_player/icons.py`) and a few more
  drawn in the same line for this page. Nothing from outside.
- Covers: drawn by Hearthsong on the PC and put in the backup (`covers/`); nothing from outside.
- `icons/icon-*.png`: Hearthsong's own app icon (the red I4: cream H, star, flame), made for Hearthsong
  (`memo_player/art/_shared/sign.png`), put on the parchment colour. Nothing from outside.

## Code

- All of it written for Hearthsong; no outside libraries. The zip is read with the browser's own
  `DecompressionStream`, the lyrics editor uses the phone's own monospace font.
