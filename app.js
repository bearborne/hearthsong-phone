// Hearthsong on the iPhone: stage 3 of PHONE_COMPANION_PLAN.md (in the Hearthsong folder).
// Opens the backup Hearthsong writes into Drive on every close (Saved\Hearthsong backup.zip), keeps it on
// the phone (IndexedDB) so it works offline, and shows the library and full song pages. Read-only for now.
// Stage 4: the listening copies (Saved\Listening\<month>.zip) play here, with the lyrics lighting up along.
"use strict";

const FORMAT = 1;  // the newest phone.json this page understands (phone.py PHONE_FORMAT)
const STATUSES = ["concept", "draft", "in progress", "polishing", "finished"];
const TIERS = { concept: "Common", draft: "Uncommon", "in progress": "Rare", polishing: "Epic", finished: "Legendary" };
const STATUS_COLORS = { concept: "#ece4d2", draft: "#6fc04f", "in progress": "#3d8bd8", polishing: "#a066d6", finished: "#e8862f" };
const KINDS = { chords: "Chords", melody: "Melody", riff: "Riff", thought: "Thought", voice: "Voice clip" };

const state = { data: null, base: null, changes: [], editing: null, zip: null, entries: null, urls: new Map(), search: "", status: "" };
const view = document.getElementById("view");
const trail = [];  // the pages opened since the library, so Back returns to the last one (a piece → its song)

// --- Storage on the phone ------------------------------------------------------------------------

function idb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("hearthsong", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function stored(key, value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", value === undefined ? "readonly" : "readwrite");
    const req = value === undefined ? tx.objectStore("kv").get(key) : tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  });
}

async function storedKeys() {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction("kv", "readonly").objectStore("kv").getAllKeys();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// --- Reading the backup ------------------------------------------------------------------------------

async function load(blob) {
  const entries = await Unzip.entries(blob);
  const entry = entries.get("phone.json");
  if (!entry) throw new Error("This zip has no phone.json. Pick “Hearthsong backup.zip” in Drive → Hearthsong → Saved.");
  const data = JSON.parse(await (await Unzip.read(blob, entry)).text());
  if (data.app !== "Hearthsong") throw new Error("This isn't a Hearthsong backup.");
  if (data.format > FORMAT) throw new Error("This backup is from a newer Hearthsong. Update the page (close it and open it again while online).");
  for (const url of state.urls.values()) URL.revokeObjectURL(url);
  Object.assign(state, { base: data, zip: blob, entries, urls: new Map() });
  forgetReceived();  // the PC has taken in these phone changes: they're in the backup now
  refreshData();
}

async function fileUrl(name) {  // a picture or voice clip from the zip, as an address the page can show
  if (state.urls.has(name)) return state.urls.get(name);
  if (name.startsWith("phone:")) {  // added on this phone, not sent yet or not back in a backup
    const blob = await stored("added:" + name.slice(6));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    state.urls.set(name, url);
    return url;
  }
  const entry = state.entries.get(name);
  if (!entry) return null;
  const types = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
                  m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac" };
  const url = URL.createObjectURL(await Unzip.read(state.zip, entry, types[name.split(".").pop().toLowerCase()] || ""));
  state.urls.set(name, url);
  return url;
}

document.getElementById("picker").addEventListener("change", async (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  if (!files.length) return;
  // Several can be picked at once: the backup (the zip with phone.json) and the Listening month zips
  let backup = false;
  const opened = [], problems = [];
  for (const file of files) {
    try {
      const entries = await Unzip.entries(file);
      const month = (file.name.match(/(\d{4}-\d{2})/) || [])[1];
      if (entries.has("phone.json")) {
        await load(file);
        await stored("backup", file);
        backup = true;
      } else if (month && entries.size && [...entries.keys()].every(n => n.endsWith(".m4a"))) {
        await stored("listen:" + month, file);
        months.delete(month);
        state.haveMonths.add(month);
        opened.push(month);
      } else {
        problems.push(`${file.name} isn't a Hearthsong backup or listening zip.`);
      }
    } catch (e) {
      problems.push(`${file.name}: ${e.message}`);
    }
  }
  const said = [backup && "the backup", opened.length && `listening copies for ${opened.sort().map(monthName).join(", ")}`].filter(Boolean);
  notice([said.length && `Opened ${said.join(" and ")}.`, ...problems].filter(Boolean).join(" "));
  if (backup || opened.length) render();
});

// --- Small helpers ---------------------------------------------------------------------------------------

const esc = (text) => String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function when(iso, withTime = true) {
  if (!iso) return "";
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  return withTime ? `${day}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
}

function length(seconds) {
  if (!seconds) return "";
  const s = Math.round(seconds);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
                   : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const dot = (status) => `<span class="dot" style="background:${STATUS_COLORS[status] || "transparent"}" title="${esc(status || "no status")}"></span>`;
const stars = (n) => n ? `<span class="stars" aria-label="${n} stars">${"★".repeat(n)}<span class="off">${"★".repeat(5 - n)}</span></span>` : "";

function notice(text) {
  const box = document.createElement("div");
  box.className = "notice";
  box.textContent = text;
  document.body.append(box);
  setTimeout(() => box.remove(), 6000);
}

function section(title, body) {
  return body ? `<section><h2>${esc(title)}</h2>${body}</section>` : "";
}

// --- Screens ---------------------------------------------------------------------------------------------

function render() {
  const data = state.data;
  document.getElementById("saved").textContent = data ? `Saved ${when(data.saved)} · save ${data.save}` : "Nothing opened yet";
  const [, kind, id] = location.hash.split("/");
  const back = document.getElementById("back");
  back.hidden = !kind || !data;
  back.textContent = trail.length > 1 ? "‹ Back" : "‹ Library";
  updatePending();
  if (!data) return welcome();
  updateBar();
  if (kind === "song") return songPage(data.songs.find(s => String(s.id) === id));
  if (kind === "memo") return memoPage(data.memos.find(m => m.code === id));
  library();
  window.scrollTo(0, state.scroll || 0);
}

function welcome() {
  view.innerHTML = `
    <div class="welcome">
      <img src="icons/icon-192.png" alt="" width="96" height="96">
      <h1>Hearthsong</h1>
      <p>Tap <b>Open</b>, then go to <b>Drive → Hearthsong → Saved</b> and pick <b>Hearthsong backup.zip</b>.</p>
      <p class="hint">Hearthsong writes it each time it closes on your PC. Once opened, it stays on this phone and works offline.</p>
    </div>`;
}

function matches(text) {
  return !state.search || String(text || "").toLowerCase().includes(state.search.toLowerCase());
}

function library() {
  const filters = ["", ...STATUSES].map(s =>
    `<button class="chip${state.status === s ? " on" : ""}" data-status="${esc(s)}">${s ? dot(s) + esc(TIERS[s]) : "All"}</button>`).join("");
  view.innerHTML = `
    <div class="tools">
      <input type="search" id="search" placeholder="Search songs and memos" value="${esc(state.search)}" autocomplete="off">
      <div class="chips">${filters}</div>
    </div>
    <div id="results"></div>
    <p class="small storage" id="storage"></p>`;
  fillStorage();
  libraryRows();
  const search = document.getElementById("search");
  search.addEventListener("input", () => { state.search = search.value; libraryRows(); });  // only the lists: the box keeps the keyboard
  view.querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => {
    state.status = b.dataset.status;
    view.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
    libraryRows();
  }));
}

function libraryRows() {
  const { songs, memos } = state.data;
  const byCode = new Map(memos.map(m => [m.code, m]));
  const songRows = songs
    .filter(s => (!state.status || s.status === state.status) &&
                 (matches(s.title) || matches(s.subtitle) || s.pieces.some(p => matches(byCode.get(p.memo)?.title))))
    .sort((a, b) => a.title.localeCompare(b.title))
    .map(s => `<a class="row" href="#/song/${s.id}">${dot(s.status)}<span class="name">${esc(s.title)}</span>
               <span class="meta">${s.pieces.length} ${s.pieces.length === 1 ? "piece" : "pieces"}</span></a>`).join("");
  const memoRows = memos
    .filter(m => m.song == null && (!state.status || m.status === state.status) && matches(m.title))
    .map(m => `<a class="row" href="#/memo/${m.code}">${dot(m.status)}<span class="name">${esc(m.title)}</span>
               <span class="meta">${length(m.length)}</span></a>`).join("");
  document.getElementById("results").innerHTML = `
    ${missingMonths()}
    ${section("Songs", songRows ? `<div class="rows">${songRows}</div>` : "")}
    ${section("Memos not in a song", memoRows ? `<div class="rows">${memoRows}</div>` : "")}
    ${!songRows && !memoRows ? `<p class="empty">Nothing matches.</p>` : ""}`;
}

function songPage(song) {
  if (!song) return notFound();
  const editing = state.editing === "song:" + song.id;
  const byCode = new Map(state.data.memos.map(m => [m.code, m]));
  const facts = [
    song.status && `${dot(song.status)}${esc(TIERS[song.status])}`, song.rating && stars(song.rating),
    song.mood && esc(song.mood), song.genre && esc(song.genre), song.song_key && `Key ${esc(song.song_key)}`,
    song.bpm && `${esc(song.bpm)} BPM`, song.stage && esc(song.stage),
  ].filter(Boolean).map(f => `<span class="fact">${f}</span>`).join("");
  const chords = (song.chords_section || []).map(c => `
    <div class="chordset">
      ${song.chords_section.length > 1 ? `<div class="small">${esc(byCode.get(c.memo)?.title || "")}</div>` : ""}
      <div class="chordnames">${esc(c.chords)}</div>
      <div class="small">${esc(c.capo_words)}</div>
    </div>`).join("");
  const pieces = song.pieces.map((p, i) => {
    const m = byCode.get(p.memo);
    return m ? `<div class="piece">${playButton(m)}<a class="row" href="#/memo/${m.code}"><span class="num">${i + 1}</span>${dot(m.status)}
               <span class="name">${esc(m.title)}${p.label ? `<span class="label">${esc(p.label)}</span>` : ""}</span>
               <span class="meta">${esc(p.part || "")} ${length(m.length)}</span></a></div>` : "";
  }).join("");
  const tickAttr = (s) => typeof s.id === "number" ? `data-tick="${s.id}"` : s.unsent ? `data-ticknew="${esc(s.id.slice(4))}"` : "disabled";
  const steps = song.next_steps.map(s => `<li class="${s.done ? "done" : ""}"><button class="tick" ${tickAttr(s)}
      aria-label="${s.done ? "Untick" : "Tick"}">${s.done ? "☑" : "☐"}</button><span>${esc(s.text)}${isNew(s) ? newTag : ""}</span>${removeButton(s, editing)}</li>`).join("");
  const fragments = song.fragments.map(f => f.kind === "voice"
    ? `<div class="fragment"><div class="small">${KINDS.voice}${f.label ? ": " + esc(f.label) : ""}${isNew(f) ? newTag : ""}${removeButton(f, editing)}</div><audio controls preload="none" data-file="${esc(f.file)}"></audio></div>`
    : `<div class="fragment"><div class="small">${esc(KINDS[f.kind] || "")}${isNew(f) ? newTag : ""}${removeButton(f, editing)}</div><div class="text">${esc(f.text)}</div></div>`).join("");
  const journal = song.journal.map(j => `<div class="entry"><div class="small">${when(j.made, false)}${isNew(j) ? newTag : ""}${removeButton(j, editing)}</div><div class="text">${esc(j.text)}</div></div>`).join("");
  const inspo = song.inspiration.map(i => i.kind === "text"
    ? `<blockquote>${esc(i.text)}${removeButton(i, editing)}</blockquote>`
    : `<figure><img alt="" loading="lazy" data-file="${esc(i.file)}">${removeButton(i, editing)}</figure>`).join("");
  const field = (name, label, value, attrs = "") => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  view.innerHTML = `
    <article class="page">
      ${editing ? `
      <form class="editform" id="songform">
        ${field("title", "Title", song.title, "required")}
        ${field("subtitle", "Subtitle", song.subtitle)}
        <div class="fields">${field("mood", "Mood", song.mood)}${field("genre", "Genre", song.genre)}</div>
        <div class="fields">${field("song_key", "Key", song.song_key)}${field("bpm", "BPM", song.bpm, 'inputmode="numeric"')}${field("stage", "Stage", song.stage)}</div>
        <label class="field"><span>Notes</span><textarea name="notes" rows="6">${esc(song.notes)}</textarea></label>
        <div class="formbuttons"><button class="primary">Done</button><button type="button" id="canceledit">Cancel</button></div>
      </form>` : `
      <div class="titlerow"><h1>${esc(song.title)}</h1><button class="editbtn" id="edit">Edit</button></div>
      ${song.subtitle ? `<p class="subtitle">${esc(song.subtitle)}</p>` : ""}
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${song.info ? `<p class="info">${esc(song.info)}</p>` : ""}
      ${section("Notes", song.notes ? `<div class="text">${esc(song.notes)}</div>` : "")}`}
      ${section("Chords", chords)}
      ${section("Pieces", pieces ? `<div class="rows">${pieces}</div>` : "")}
      ${section("Next steps", (steps ? `<ul class="steps">${steps}</ul>` : "") + (editing ? addForm("steps") : ""))}
      ${section("Fragments", fragments + (editing ? addForm("fragments") : ""))}
      ${section("Journal", journal + (editing ? addForm("journal") : ""))}
      ${section("Inspiration", (inspo ? `<div class="inspo">${inspo}</div>` : "") + (editing ? addForm("inspiration") : ""))}
      ${editing ? "" : `<p class="small editnote">Tap Edit to change this page or add steps, fragments, journal entries, pictures and audio.</p>`}
    </article>`;
  fillFiles();
  hookPlayButtons();
  hookSongEdits(song);
  if (!state.keepScroll) window.scrollTo(0, 0);
  state.keepScroll = false;
}

function memoPage(memo) {
  if (!memo) return notFound();
  const song = memo.song != null ? state.data.songs.find(s => s.id === memo.song) : null;
  const facts = [
    memo.status && `${dot(memo.status)}${esc(TIERS[memo.status])}`, memo.rating && stars(memo.rating),
    memo.length && length(memo.length), memo.date && when(memo.date, false), memo.part && esc(memo.part),
  ].filter(Boolean).map(f => `<span class="fact">${f}</span>`).join("");
  const lines = memo.lyrics?.lines || [];
  const hasChords = lines.some(l => l.chord);
  if (state.editing === "lyrics:" + memo.code) return lyricsEditor(memo);
  const editing = state.editing === "memo:" + memo.code;
  view.innerHTML = `
    <article class="page">
      <div class="titlerow"><h1>${esc(memo.title)}</h1><button class="editbtn" id="edit">${editing ? "Done" : "Edit"}</button></div>
      ${song ? `<p class="subtitle">from <a href="#/song/${song.id}">${esc(song.title)}</a></p>` : ""}
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${memo.info ? `<p class="info">${esc(memo.info)}</p>` : ""}
      ${editing ? memoEditor(memo) : ""}
      <div class="listen">${playButton(memo, true)}<span class="small" id="listen-note">${esc(listenNote(memo))}</span></div>
      ${lines.length || editing ? `<h2>${memo.lyrics?.edited ? "Lyrics and chords · edited by you" : "Lyrics and chords"}</h2>
        ${editing ? `<button class="wide" id="editlyrics">Edit lyrics and chords</button>` : ""}
        ${hasChords || memo.chords ? `<div class="shift">
          <span class="group">Capo<button data-shift="capo" data-by="-1" aria-label="Capo down">−</button><b id="capo">0</b><button data-shift="capo" data-by="1" aria-label="Capo up">+</button></span>
          <span class="group">Transpose<button data-shift="semi" data-by="-1" aria-label="Transpose down">−</button><b id="semi">0</b><button data-shift="semi" data-by="1" aria-label="Transpose up">+</button></span>
        </div>` : ""}
        <div class="small" id="key"></div><div class="sheet" id="sheet"></div>`
      : `<p class="empty">No lyrics or chords yet.</p>`}
    </article>`;
  state.shift = { capo: 0, semi: 0 };  // only for looking, like the PC's sheet: never saved
  drawSheet(memo);
  view.querySelectorAll("[data-shift]").forEach(b => b.addEventListener("click", () => {
    const which = b.dataset.shift, by = Number(b.dataset.by);
    state.shift[which] = which === "capo" ? Math.max(0, Math.min(11, state.shift[which] + by))
                                          : ((state.shift[which] + by + 17) % 12) - 5;  // -5 … +6
    drawSheet(memo);
  }));
  hookPlayButtons();
  hookMemoEdits(memo);
  if (audio.paused && player.memo?.code !== memo.code) prepare(memo);  // so Play starts at once (iPhone wants that)
  if (!state.keepScroll) window.scrollTo(0, 0);
  state.keepScroll = false;
}

function drawSheet(memo) {
  const sheet = document.getElementById("sheet");
  if (!sheet) return;
  const { capo, semi } = state.shift;
  document.getElementById("capo").textContent = capo;
  document.getElementById("semi").textContent = semi > 0 ? "+" + semi : semi;
  const key = memo.chords ? [memo.chords.key && `Key ${esc(shiftChords(memo.chords.key, semi))}`,
                             memo.chords.bpm && `${esc(memo.chords.bpm)} BPM`, capo && `capo on ${capo}`].filter(Boolean).join(" · ") : "";
  document.getElementById("key").innerHTML = key;
  sheet.innerHTML = (memo.lyrics?.lines || []).map(l => {
    const timed = l.start != null ? ` data-start="${l.start}"` : "";
    const text = l.chord ? shiftLine(l.text, semi - capo) : l.text;
    return `<div class="line${l.chord ? " chord" : ""}${!l.chord && !l.text.trim() ? " gap" : ""}"${timed}>${esc(text) || "&nbsp;"}</div>`;
  }).join("");
  sheet.querySelectorAll("[data-start]").forEach(el => el.addEventListener("click", () => playFrom(memo, Number(el.dataset.start))));
  state.lit = null;
  follow();
}

// --- Chords: capo and transpose (sharps, as the PC writes them; flats stay flats) ----------------------

const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function shiftNote(letter, accidental, by) {
  const i = (NOTE[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + by + 120) % 12;
  return (accidental === "b" ? FLAT : SHARP)[i];
}

function shiftChord(token, by) {
  const m = token.match(/^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/);
  if (!m || !by) return token;
  return shiftNote(m[1], m[2], by) + m[3] + (m[4] ? "/" + shiftNote(m[4], m[5], by) : "");
}

const shiftChords = (text, by) => text.replace(/^\S+/, t => shiftChord(t, by));  // "G# minor" → "A minor"

function shiftLine(line, by) {  // each chord stays where it was over the words, at least a space apart
  if (!by) return line;
  let out = "";
  for (const m of line.matchAll(/\S+/g)) {
    const at = Math.max(m.index, out.length ? out.length + 1 : 0);
    out = out.padEnd(at, " ") + shiftChord(m[0], by);
  }
  return out;
}

function notFound() {
  view.innerHTML = `<p class="empty">This isn't in the backup any more. <a href="#">Back to the library</a></p>`;
}

async function fillFiles() {
  for (const el of view.querySelectorAll("[data-file]")) {
    try {
      const url = await fileUrl(el.dataset.file);
      if (url) el.src = url; else el.replaceWith(Object.assign(document.createElement("div"), { className: "small", textContent: "(not in the backup)" }));
    } catch (e) {
      console.warn(e);
    }
  }
}

// --- Listening copies and the player (stage 4) ------------------------------------------------------------

const months = new Map();  // month → {blob, entries}, read once
window.monthZips = months;
state.haveMonths = new Set();
const audio = new Audio();
audio.preload = "auto";
const player = { memo: null, url: null, ready: null };
const monthName = (month) => new Date(month + "-15").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

async function monthZip(month) {
  if (months.has(month)) return months.get(month);
  const blob = await stored("listen:" + month);
  if (!blob) return null;
  const zip = { blob, entries: await Unzip.entries(blob) };
  months.set(month, zip);
  return zip;
}

function listenNote(memo) {
  if (!memo.month) return "No listening copy yet: Hearthsong makes them on the PC while it's open.";
  if (!state.haveMonths.has(memo.month)) return `To play it, tap Open and pick Listening → ${memo.month}.zip (in Drive → Hearthsong → Saved).`;
  return "";
}

function missingMonths() {
  const wanted = new Set(state.data.memos.map(m => m.month).filter(Boolean));
  const missing = [...wanted].filter(m => !state.haveMonths.has(m)).sort();
  if (!missing.length) return "";
  return `<p class="hint">To play memos here, tap Open and also pick ${missing.length === 1 ? "this zip" : "these zips"} in
    Drive → Hearthsong → Saved → Listening: ${missing.map(m => `<b>${m}.zip</b>`).join(", ")}.</p>`;
}

function playButton(memo, big = false) {
  const on = player.memo?.code === memo.code && !audio.paused;
  return `<button class="play${big ? " big" : ""}" data-play="${esc(memo.code)}" aria-label="${on ? "Pause" : "Play"} ${esc(memo.title)}"
           ${memo.month ? "" : "disabled"}>${on ? "❚❚" : "▶"}${big ? `<span>${on ? "Pause" : "Play"}</span>` : ""}</button>`;
}

function hookPlayButtons() {
  view.querySelectorAll("[data-play]").forEach(b => b.addEventListener("click", () => {
    const memo = state.data.memos.find(m => m.code === b.dataset.play);
    if (memo) toggle(memo);
  }));
}

async function prepare(memo) {  // the copy's address set on the player, not playing yet
  if (player.memo?.code === memo.code && player.url) return true;
  const zip = memo.month && await monthZip(memo.month);
  const entry = zip && zip.entries.get(memo.code + ".m4a");
  if (!entry) return false;
  const blob = await Unzip.read(zip.blob, entry, "audio/mp4");
  if (player.url) URL.revokeObjectURL(player.url);
  Object.assign(player, { memo, url: URL.createObjectURL(blob) });
  audio.src = player.url;
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: memo.title, artist: "Hearthsong",
      album: state.data.songs.find(s => s.id === memo.song)?.title || "",
      artwork: [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
  }
  updateBar();
  return true;
}

async function toggle(memo) {
  if (player.memo?.code === memo.code && player.url) {  // ready: straight away, inside the tap (iPhones ask that)
    if (audio.paused) audio.play().catch(e => notice(e.message)); else audio.pause();
    return;
  }
  unlock();
  if (!await prepare(memo)) return notice(listenNote(memo) || "This memo's listening copy isn't in that zip.");
  audio.play().catch(() => updateBar());  // if the phone wants another tap, the bar's Play button is there
}

async function playFrom(memo, seconds) {
  if (player.memo?.code !== memo.code) {
    unlock();
    if (!await prepare(memo)) return notice(listenNote(memo));
  }
  audio.currentTime = seconds;
  if (audio.paused) audio.play().catch(() => updateBar());
}

// An iPhone only lets sound start inside a tap. Playing a moment of silence at the first tap opens the
// player for later, so a copy that has to be read first can still start on its own.
let unlocked = false;
function unlock() {
  if (unlocked) return;
  unlocked = true;
  if (player.url) return;
  const silence = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  audio.src = silence;
  audio.play().catch(() => {});
}

// The bar at the bottom: what's playing, play/pause, back 10 s, the position
const bar = document.getElementById("player");
const seek = document.getElementById("seek");
let seeking = false;

function clock(seconds) {
  if (!isFinite(seconds)) return "0:00";
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function updateBar() {
  const memo = player.memo;
  bar.hidden = !memo;
  document.body.classList.toggle("has-player", !!memo);
  if (!memo) return;
  const title = document.getElementById("ptitle");
  title.textContent = memo.title;
  title.href = `#/memo/${memo.code}`;
  document.getElementById("pplay").textContent = audio.paused ? "▶" : "❚❚";
  document.getElementById("pplay").setAttribute("aria-label", audio.paused ? "Play" : "Pause");
  const duration = isFinite(audio.duration) ? audio.duration : (memo.length || 0);
  if (!seeking) seek.value = duration ? Math.round(audio.currentTime / duration * 1000) : 0;
  document.getElementById("ptime").textContent = `${clock(audio.currentTime)} / ${clock(duration)}`;
  view.querySelectorAll("[data-play]").forEach(b => {
    const on = b.dataset.play === memo.code && !audio.paused;
    b.firstChild.textContent = on ? "❚❚" : "▶";
    const word = b.querySelector("span");
    if (word) word.textContent = on ? "Pause" : "Play";
  });
}

document.getElementById("pplay").addEventListener("click", () => {
  if (!player.url) return;
  if (audio.paused) audio.play().catch(e => notice(e.message)); else audio.pause();
});
document.getElementById("pback").addEventListener("click", () => { audio.currentTime = Math.max(0, audio.currentTime - 10); });
seek.addEventListener("input", () => {
  seeking = true;
  const duration = audio.duration || player.memo?.length || 0;
  document.getElementById("ptime").textContent = `${clock(seek.value / 1000 * duration)} / ${clock(duration)}`;
});
seek.addEventListener("change", () => {
  const duration = audio.duration || 0;
  if (duration) audio.currentTime = seek.value / 1000 * duration;
  seeking = false;
});
for (const name of ["play", "pause", "ended", "loadedmetadata", "durationchange"]) audio.addEventListener(name, updateBar);
audio.addEventListener("timeupdate", () => { updateBar(); follow(); });
audio.addEventListener("play", () => requestAnimationFrame(tick));

if ("mediaSession" in navigator) {  // the lock screen's buttons
  const actions = {
    play: () => audio.play(), pause: () => audio.pause(),
    seekbackward: () => { audio.currentTime = Math.max(0, audio.currentTime - 10); },
    seekforward: () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10); },
    seekto: (d) => { audio.currentTime = d.seekTime; },
  };
  for (const [name, run] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(name, run); } catch (e) { /* not on this phone */ }
  }
}

// The lyrics follow along: the line being sung (and its chords) lights up and scrolls into view,
// unless you scrolled yourself in the last few seconds.
let touchedAt = 0;
for (const name of ["touchmove", "wheel"]) window.addEventListener(name, () => { touchedAt = Date.now(); }, { passive: true });

function tick() {
  follow();
  if (!audio.paused) requestAnimationFrame(tick);
}

function follow() {
  const sheet = document.getElementById("sheet");
  const [, kind, id] = location.hash.split("/");
  if (!sheet || kind !== "memo" || player.memo?.code !== id) return;
  const t = audio.currentTime;
  let now = null;
  for (const el of sheet.querySelectorAll("[data-start]")) {
    const start = Number(el.dataset.start);
    if (start <= t + 0.15 && (now === null || start >= now)) now = start;
  }
  if (now === state.lit) return;
  state.lit = now;
  let first = null;
  for (const el of sheet.querySelectorAll("[data-start]")) {
    const on = now !== null && Number(el.dataset.start) === now;
    el.classList.toggle("now", on);
    if (on && !first) first = el;
  }
  if (first && !audio.paused && Date.now() - touchedAt > 4000) {
    const box = first.getBoundingClientRect();
    const top = document.querySelector(".top").getBoundingClientRect().bottom + 10;
    const bottom = (bar.hidden ? window.innerHeight : bar.getBoundingClientRect().top) - 10;
    if (box.top < top || box.bottom > bottom) window.scrollBy({ top: box.top - (top + bottom) / 2 + box.height / 2, behavior: "smooth" });
  }
}

// --- Slow + reverb (stage 5): only for listening here, never saved, the recordings never changed --------------

const sound = { speed: 100, reverb: 0, keepPitch: true, ctx: null, dry: null, wet: null };

function setSpeed(percent) {
  sound.speed = percent;
  audio.playbackRate = percent / 100;  // the phone's own speed control: almost no battery
  document.getElementById("speed").value = percent;
  document.getElementById("speedv").textContent = percent + "%";
}

function setKeepPitch(on) {
  sound.keepPitch = on;
  audio.preservesPitch = on;
  audio.webkitPreservesPitch = on;  // older iPhones
  document.getElementById("keeppitch").checked = on;
}

function roomSound(ctx, seconds = 2.6) {  // made here, no sound file: soft noise that dies away, a little different per side
  const rate = ctx.sampleRate, length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let side = 0; side < 2; side++) {
    const data = impulse.getChannelData(side);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const fade = Math.pow(1 - i / length, 3.2);
      low += 0.35 * ((Math.random() * 2 - 1) - low);  // a gentle low-pass: a warm room, not a hiss
      data[i] = low * fade * (i < rate * 0.012 ? i / (rate * 0.012) : 1);
    }
  }
  return impulse;
}

function reverbGraph() {  // made the first time reverb is turned up (from then on sound goes through it)
  if (sound.ctx) return true;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return false;
  const ctx = new Context();
  const source = ctx.createMediaElementSource(audio);
  const dry = ctx.createGain(), wet = ctx.createGain(), room = ctx.createConvolver();
  room.buffer = roomSound(ctx);
  source.connect(dry).connect(ctx.destination);
  source.connect(room).connect(wet).connect(ctx.destination);
  Object.assign(sound, { ctx, dry, wet });
  return true;
}

function setReverb(amount) {
  sound.reverb = amount;
  document.getElementById("reverb").value = amount;
  document.getElementById("reverbv").textContent = amount;
  document.getElementById("reverbnote").hidden = !amount;
  if (!amount && !sound.ctx) return;
  if (!reverbGraph()) return notice("This phone's browser can't add reverb.");
  if (sound.ctx.state === "suspended") sound.ctx.resume();
  const mix = amount / 100;
  sound.dry.gain.value = 1 - 0.35 * mix;
  sound.wet.gain.value = 0.9 * mix;
}

function updateSoundButton() {
  const on = sound.speed !== 100 || sound.reverb > 0;
  const button = document.getElementById("psound");
  button.classList.toggle("on", on);
  button.textContent = !on ? "Slow · Reverb" : sound.speed === 100 ? "Reverb"
                    : sound.reverb ? `${sound.speed}% · reverb` : `${sound.speed}%`;
}

document.getElementById("psound").addEventListener("click", () => {
  const panel = document.getElementById("sound");
  panel.hidden = !panel.hidden;
  document.getElementById("psound").setAttribute("aria-expanded", String(!panel.hidden));
  document.body.classList.toggle("has-sound", !panel.hidden);
  state.lit = null;
  follow();
});
// the page can always scroll its last line above the bar, whatever its height
if ("ResizeObserver" in window) new ResizeObserver(() => {
  document.body.style.paddingBottom = bar.hidden ? "" : `${bar.offsetHeight + 24}px`;
}).observe(bar);
document.getElementById("speed").addEventListener("input", (e) => { setSpeed(Number(e.target.value)); updateSoundButton(); });
document.getElementById("keeppitch").addEventListener("change", (e) => setKeepPitch(e.target.checked));
document.getElementById("reverb").addEventListener("input", (e) => { setReverb(Number(e.target.value)); updateSoundButton(); });
document.getElementById("slowed").addEventListener("click", () => { setSpeed(80); setReverb(50); updateSoundButton(); });  // the PC's starter preset
document.getElementById("plain").addEventListener("click", () => { setSpeed(100); setReverb(0); updateSoundButton(); });
// a new memo's address resets the speed on some phones: put it back once it's loaded
audio.addEventListener("loadedmetadata", () => { audio.playbackRate = sound.speed / 100; setKeepPitch(sound.keepPitch); });
setKeepPitch(true);

// --- Start -------------------------------------------------------------------------------------------------

document.getElementById("back").addEventListener("click", () => { if (trail.length > 1) history.back(); else location.hash = ""; });
window.addEventListener("hashchange", () => {
  if (!location.hash.includes("/")) trail.length = 0;
  else if (trail[trail.length - 2] === location.hash) trail.pop();
  else trail.push(location.hash);
  if (!location.hash.includes("/")) state.scroll = state.lastLibraryScroll || 0;
  render();
});
window.addEventListener("scroll", () => { if (!location.hash.includes("/")) state.lastLibraryScroll = window.scrollY; }, { passive: true });

window.addEventListener("DOMContentLoaded", async () => {
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});  // ask Safari not to clear it
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(e => console.warn("Offline copy not set up:", e));
  }
  try {
    state.changes = (await stored("changes")) || [];
    for (const key of await storedKeys()) if (String(key).startsWith("listen:")) state.haveMonths.add(key.slice(7));
    const blob = await stored("backup");
    if (blob) await load(blob);
  } catch (e) {
    notice(`The saved backup couldn't be read: ${e.message} Tap Open to pick it again.`);
  }
  render();
});
