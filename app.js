// Hearthsong on the iPhone: stage 3 of PHONE_COMPANION_PLAN.md (in the Hearthsong folder).
// Opens the backup Hearthsong writes into Drive on every close (Saved\Hearthsong backup.zip), keeps it on
// the phone (IndexedDB) so it works offline, and shows the library and full song pages. Read-only for now.
"use strict";

const FORMAT = 1;  // the newest phone.json this page understands (phone.py PHONE_FORMAT)
const STATUSES = ["concept", "draft", "in progress", "polishing", "finished"];
const TIERS = { concept: "Common", draft: "Uncommon", "in progress": "Rare", polishing: "Epic", finished: "Legendary" };
const STATUS_COLORS = { concept: "#ece4d2", draft: "#6fc04f", "in progress": "#3d8bd8", polishing: "#a066d6", finished: "#e8862f" };
const KINDS = { chords: "Chords", melody: "Melody", riff: "Riff", thought: "Thought", voice: "Voice clip" };

const state = { data: null, zip: null, entries: null, urls: new Map(), search: "", status: "" };
const view = document.getElementById("view");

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

// --- Reading the backup ------------------------------------------------------------------------------

async function load(blob) {
  const entries = await Unzip.entries(blob);
  const entry = entries.get("phone.json");
  if (!entry) throw new Error("This zip has no phone.json. Pick “Hearthsong backup.zip” in Drive → Hearthsong → Saved.");
  const data = JSON.parse(await (await Unzip.read(blob, entry)).text());
  if (data.app !== "Hearthsong") throw new Error("This isn't a Hearthsong backup.");
  if (data.format > FORMAT) throw new Error("This backup is from a newer Hearthsong. Update the page (close it and open it again while online).");
  for (const url of state.urls.values()) URL.revokeObjectURL(url);
  Object.assign(state, { data, zip: blob, entries, urls: new Map() });
}

async function fileUrl(name) {  // a picture or voice clip from the zip, as an address the page can show
  if (state.urls.has(name)) return state.urls.get(name);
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
  // several can be picked at once (later: the listening copies' month zips); the backup is the one with phone.json
  let problem = null;
  for (const file of files) {
    try {
      await load(file);
      await stored("backup", file);
      problem = null;
      break;
    } catch (e) {
      problem = e;
    }
  }
  if (problem) return notice(problem.message);
  render();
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
  document.getElementById("back").hidden = !kind || !data;
  if (!data) return welcome();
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
  const { songs, memos } = state.data;
  const byCode = new Map(memos.map(m => [m.code, m]));
  const filters = ["", ...STATUSES].map(s =>
    `<button class="chip${state.status === s ? " on" : ""}" data-status="${esc(s)}">${s ? dot(s) + esc(TIERS[s]) : "All"}</button>`).join("");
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
  view.innerHTML = `
    <div class="tools">
      <input type="search" id="search" placeholder="Search songs and memos" value="${esc(state.search)}" autocomplete="off">
      <div class="chips">${filters}</div>
    </div>
    ${section("Songs", songRows ? `<div class="rows">${songRows}</div>` : "")}
    ${section("Memos not in a song", memoRows ? `<div class="rows">${memoRows}</div>` : "")}
    ${!songRows && !memoRows ? `<p class="empty">Nothing matches.</p>` : ""}`;
  const search = document.getElementById("search");
  search.addEventListener("input", () => {
    state.search = search.value;
    library();
    const again = document.getElementById("search");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  view.querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => { state.status = b.dataset.status; library(); }));
}

function songPage(song) {
  if (!song) return notFound();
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
    return m ? `<a class="row" href="#/memo/${m.code}"><span class="num">${i + 1}</span>${dot(m.status)}
               <span class="name">${esc(m.title)}${p.label ? `<span class="label">${esc(p.label)}</span>` : ""}</span>
               <span class="meta">${esc(p.part || "")} ${length(m.length)}</span></a>` : "";
  }).join("");
  const steps = song.next_steps.map(s => `<li class="${s.done ? "done" : ""}"><span class="tick">${s.done ? "☑" : "☐"}</span>${esc(s.text)}</li>`).join("");
  const fragments = song.fragments.map(f => f.kind === "voice"
    ? `<div class="fragment"><div class="small">${KINDS.voice}${f.label ? ": " + esc(f.label) : ""}</div><audio controls preload="none" data-file="${esc(f.file)}"></audio></div>`
    : `<div class="fragment"><div class="small">${esc(KINDS[f.kind] || "")}</div><div class="text">${esc(f.text)}</div></div>`).join("");
  const journal = song.journal.map(j => `<div class="entry"><div class="small">${when(j.made, false)}</div><div class="text">${esc(j.text)}</div></div>`).join("");
  const inspo = song.inspiration.map(i => i.kind === "text"
    ? `<blockquote>${esc(i.text)}</blockquote>`
    : `<img alt="" loading="lazy" data-file="${esc(i.file)}">`).join("");
  view.innerHTML = `
    <article class="page">
      <h1>${esc(song.title)}</h1>
      ${song.subtitle ? `<p class="subtitle">${esc(song.subtitle)}</p>` : ""}
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${song.info ? `<p class="info">${esc(song.info)}</p>` : ""}
      ${section("Notes", song.notes ? `<div class="text">${esc(song.notes)}</div>` : "")}
      ${section("Chords", chords)}
      ${section("Pieces", pieces ? `<div class="rows">${pieces}</div>` : "")}
      ${section("Next steps", steps ? `<ul class="steps">${steps}</ul>` : "")}
      ${section("Fragments", fragments)}
      ${section("Journal", journal)}
      ${section("Inspiration", inspo ? `<div class="inspo">${inspo}</div>` : "")}
    </article>`;
  fillFiles();
  window.scrollTo(0, 0);
}

function memoPage(memo) {
  if (!memo) return notFound();
  const song = memo.song != null ? state.data.songs.find(s => s.id === memo.song) : null;
  const facts = [
    memo.status && `${dot(memo.status)}${esc(TIERS[memo.status])}`, memo.rating && stars(memo.rating),
    memo.length && length(memo.length), memo.date && when(memo.date, false), memo.part && esc(memo.part),
  ].filter(Boolean).map(f => `<span class="fact">${f}</span>`).join("");
  const lines = memo.lyrics?.lines || [];
  const sheet = lines.map(l => l.chord
    ? `<div class="line chord">${esc(l.text) || "&nbsp;"}</div>`
    : `<div class="line${l.text.trim() ? "" : " gap"}">${esc(l.text) || "&nbsp;"}</div>`).join("");
  const key = memo.chords ? [memo.chords.key && `Key ${esc(memo.chords.key)}`, memo.chords.bpm && `${esc(memo.chords.bpm)} BPM`].filter(Boolean).join(" · ") : "";
  view.innerHTML = `
    <article class="page">
      <h1>${esc(memo.title)}</h1>
      ${song ? `<p class="subtitle">from <a href="#/song/${song.id}">${esc(song.title)}</a></p>` : ""}
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${memo.info ? `<p class="info">${esc(memo.info)}</p>` : ""}
      ${section(memo.lyrics?.edited ? "Lyrics and chords · edited by you" : "Lyrics and chords",
                sheet ? `${key ? `<div class="small">${key}</div>` : ""}<div class="sheet">${sheet}</div>` : "")}
      ${!sheet ? `<p class="empty">No lyrics or chords yet.</p>` : ""}
    </article>`;
  window.scrollTo(0, 0);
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

// --- Start -------------------------------------------------------------------------------------------------

document.getElementById("back").addEventListener("click", () => { location.hash = ""; });
window.addEventListener("hashchange", () => {
  if (!location.hash.includes("/")) state.scroll = state.lastLibraryScroll || 0;
  render();
});
window.addEventListener("scroll", () => { if (!location.hash.includes("/")) state.lastLibraryScroll = window.scrollY; }, { passive: true });

(async () => {
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});  // ask Safari not to clear it
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(e => console.warn("Offline copy not set up:", e));
  }
  try {
    const blob = await stored("backup");
    if (blob) await load(blob);
  } catch (e) {
    notice(`The saved backup couldn't be read: ${e.message} Tap Open to pick it again.`);
  }
  render();
})();
