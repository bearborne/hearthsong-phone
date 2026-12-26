// Hearthsong on the iPhone: stage 3 of PHONE_COMPANION_PLAN.md (in the Hearthsong folder).
// Opens the file Hearthsong writes into iCloud Drive on every close (Hearthsong phone.zip; the full backup works too), keeps it on
// the phone (IndexedDB) so it works offline, and shows the library and full song pages. Read-only for now.
// Stage 4: the listening copies (Hearthsong songs.zip, all in one) play here, with the lyrics lighting up along.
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
  if (!entry) throw new Error("This zip has no phone.json. Pick “Hearthsong phone.zip” in iCloud Drive → Hearthsong.");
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
  // The backup (the zip with phone.json) and the songs zip (every listening copy), told apart by what's inside
  let backup = false, songs = 0;
  const problems = [];
  for (const file of files) {
    let kept = true;
    const busy = notice(`Opening ${file.name} (${sizeWords(file.size)})… Keep this page open.`, true);
    try {
      const entries = await Unzip.entries(file);
      if (entries.has("phone.json")) {
        await load(file);
        backup = true;
        await stored("backup", file).catch(e => { kept = false; throw e; });
      } else if (entries.size && [...entries.keys()].every(n => n.endsWith(".m4a"))) {
        const month = (file.name.match(/^(\d{4}-\d{2})/) || [])[1];  // a month zip from before 2026-12-26 still works
        const key = "listen:" + (month || "all");
        addCopies(key, file, entries);
        songs += entries.size;
        await stored(key, file).catch(e => { kept = false; throw e; });
        if (!month) for (const old of [...copyZips.keys()].filter(k => k !== key)) await dropCopies(old);
      } else {
        problems.push(`${file.name} isn't a Hearthsong backup or songs zip.`);
      }
    } catch (e) {
      problems.push(openProblem(file, e, kept));
    }
    busy.remove();
  }
  const said = [backup && "your library", songs && `${songs} song${songs === 1 ? "" : "s"} to play`].filter(Boolean);
  notice([said.length && `Opened ${said.join(" and ")}.`, ...problems].filter(Boolean).join(" "), false, problems.length ? 15000 : 6000);
  if (backup || songs) render();
});

const sizeWords = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

function openProblem(file, e, kept) {
  if (!kept) return `${file.name} is open, but this phone couldn't keep it (${e.name}): it's gone when the page closes. Is there enough free space?`;
  if (!file.size || e.name === "NotReadableError" || e.name === "NotFoundError")
    return `The iPhone didn't hand over ${file.name}. Open the Files app, tap the cloud next to the file so it downloads, then pick it here again.`;
  return `${file.name}: ${e.message}`;
}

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

function notice(text, stay = false, ms = 6000) {  // stay: until .remove(), for something that's still going on
  const box = document.createElement("div");
  box.className = "notice";
  box.textContent = text;
  document.body.append(box);
  if (!stay) setTimeout(() => box.remove(), ms);
  return box;
}

function section(title, body) {  // one of a page's sections: a cream card, as on the desktop's song page
  return body ? `<section class="card"><h2>${esc(title)}</h2>${body}</section>` : "";
}

// --- The desktop's look: page colours, covers ---------------------------------------------------------------

// A song's page colour (theme.py PAGE_COLORS with its day palette, PAGE_PALETTES): ground, accent (its first letter
// and chords), the line being sung, ink, faint ink, rules
const PAGE = {
  deeper: ["#d6bf8f", "#8f2516", "#ecd799", "#2b1d0e", "#5b4a32", "#b27252"], leather: ["#5b3d24", "#e8b04a", "#543b1f", "#f0e3c4", "#c3b194", "#a97c39"],
  oxblood: ["#5a1f1a", "#e8b04a", "#7c4226", "#f0e3c4", "#c3a891", "#a86f34"], slate: ["#38414d", "#e8794f", "#403637", "#f0dfc4", "#b9b0a0", "#99604e"],
  moss: ["#3e4a33", "#e8a24f", "#444128", "#f0e2c4", "#bbb498", "#9c7a42"], charcoal: ["#2a2622", "#e8794f", "#5b3c2e", "#f0dfc4", "#b5a893", "#92543b"],
  midnight: ["#1f2a44", "#e8b04a", "#534d46", "#f0e3c4", "#b1ac9e", "#8e7447"], indigo: ["#2c2f5e", "#e8b04a", "#594e59", "#f0e3c4", "#b5ada5", "#937653"],
  brick: ["#7d2e24", "#f0c869", "#683623", "#f1e4c6", "#d1b199", "#bc834a"], smoke: ["#536474", "#f4d58a", "#515756", "#f1e5c8", "#e8ddc3", "#aca280"],
  bottle: ["#1f3a2b", "#e8b04a", "#4f5632", "#f0e3c4", "#b1b096", "#8e7b3c"], burgundy: ["#4a1626", "#e8b04a", "#733e2f", "#f0e3c4", "#bea695", "#a16b3a"],
  aubergine: ["#3a2440", "#e8b04a", "#674843", "#f0e3c4", "#b9aa9c", "#9a7146"], walnut: ["#3d2b1f", "#e8b04a", "#694e2a", "#f0e3c4", "#baac92", "#9b7437"],
  prussian: ["#1c3040", "#e8a24f", "#514e44", "#f0e2c4", "#b0ad9c", "#8c6f48"], teal: ["#1d3f3e", "#e8b04a", "#313d2e", "#f0e3c4", "#b1b29c", "#8d7d45"],
  sepia: ["#6b4e33", "#f0c869", "#5f482c", "#f1e4c6", "#d6c6a9", "#b49151"], olive: ["#4a4a2c", "#e8b04a", "#4b4323", "#f0e3c4", "#c2b899", "#a1823c"],
  ash: ["#4a4744", "#e8794f", "#4b3932", "#f0dfc4", "#c2b4a0", "#a1624a"], gold: ["#c8a865", "#8f2516", "#e7ce88", "#2b1d0e", "#4e3c21", "#ac663e"],
};
const GROUNDS = Object.values(PAGE).filter(p => p[3] !== "#2b1d0e").map(p => p[0]);  // the dark ones: a cream letter reads on them

function pageColour(key) {  // the page takes a song's colour, or stays old paper
  const p = PAGE[key];
  document.body.classList.toggle("paged", !!p);
  const names = ["--page", "--page-accent", "--page-lit", "--page-ink", "--page-faint", "--page-rule"];
  names.forEach((name, i) => p ? document.body.style.setProperty(name, p[i]) : document.body.style.removeProperty(name));
}

const STATUS_WORDS = { concept: "Concept", draft: "Draft", "in progress": "In progress", polishing: "Polishing", finished: "Finished" };

function seeded(text) {  // the same number for the same text, so a cover's colour never changes
  let h = 0;
  for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

// A song's or memo's cover: the desktop's own picture from the backup (covers/…png), else its first letter
// on a colour (the song's page colour, or one picked by its code), framed in its status colour
function cover(kind, item) {
  const name = kind === "song" ? `covers/song-${item.id}.png` : `covers/${item.code}.png`;
  const have = state.entries?.has(name);
  const tint = kind === "song" ? (PAGE[item.page_color]?.[0] || GROUNDS[seeded(item.id) % GROUNDS.length])
                               : GROUNDS[seeded(item.code) % GROUNDS.length];
  const ring = kind === "memo" && STATUS_COLORS[item.status] ? `;border:2px solid ${STATUS_COLORS[item.status]}` : "";
  const letter = (String(item.title || "?").match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase();
  return `<span class="cover${kind === "song" ? " song" : ""}"${have ? ` data-cover="${name}"` : ""}><span class="letter" style="--tint:${tint}${ring}">${esc(letter)}</span></span>`;
}

async function fillCovers(root = view) {
  for (const el of root.querySelectorAll("[data-cover]")) {
    const name = el.dataset.cover;
    el.removeAttribute("data-cover");
    try {
      const url = await fileUrl(name);
      if (!url) continue;
      const img = new Image();
      img.alt = "";
      img.decoding = "async";
      img.onload = () => el.classList.add("has-img");
      img.src = url;
      el.prepend(img);
    } catch (e) {
      console.warn(e);
    }
  }
}

const songLength = (song, byCode) => song.pieces.reduce((t, p) => t + (byCode.get(p.memo)?.length || 0), 0);

function totalWords(seconds) {  // "18 m", "2 h 5 m", as the desktop's search plate says it
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`;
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
  pageColour(null);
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
      <img src="icons/icon-192.png" alt="" width="88" height="88">
      <h1>Hearthsong</h1>
      <p>Tap <b>Open</b>, then go to <b>iCloud Drive → Hearthsong</b> and pick <b>Hearthsong phone.zip</b>.
        To play your songs, open <b>Hearthsong songs.zip</b> next to it too.</p>
      <p class="hint">Hearthsong writes them on your PC. Once opened, they stay on this phone and work offline.</p>
    </div>`;
}

function matches(text) {
  return !state.search || String(text || "").toLowerCase().includes(state.search.toLowerCase());
}

const ICONS = {
  list: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="2" width="3" height="3"/><rect x="6" y="3" width="9" height="1.4"/><rect x="1" y="6.5" width="3" height="3"/><rect x="6" y="7.3" width="9" height="1.4"/><rect x="1" y="11" width="3" height="3"/><rect x="6" y="11.8" width="9" height="1.4"/></svg>`,
  grid: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="1" width="6" height="6"/><rect x="9" y="1" width="6" height="6"/><rect x="1" y="9" width="6" height="6"/><rect x="9" y="9" width="6" height="6"/></svg>`,
};
state.view = localStorage.getItem("hearthsong-view") === "grid" ? "grid" : "list";
state.open = new Set();  // songs folded open in the list

function library() {
  const filters = ["", ...STATUSES].map(s =>
    `<button class="chip${state.status === s ? " on" : ""}" data-status="${esc(s)}">${s ? dot(s) + esc(TIERS[s]) : "All"}</button>`).join("");
  const total = state.data.memos.reduce((t, m) => t + (m.length || 0), 0);
  const count = state.data.memos.length;
  view.innerHTML = `
    <div class="tools">
      <div class="plate"><span class="glass" aria-hidden="true">⌕</span>
        <input type="search" id="search" placeholder="Search…" value="${esc(state.search)}" autocomplete="off" aria-label="Search songs and memos">
        <span class="totals"><i>✦</i>${count} ${count === 1 ? "memo" : "memos"} · ${totalWords(total)}<i>✦</i></span></div>
      <div class="bar"><div class="chips">${filters}</div>
        <div class="views" role="group" aria-label="View">
          <button data-view="list" class="${state.view === "list" ? "on" : ""}" aria-label="List" aria-pressed="${state.view === "list"}">${ICONS.list}</button>
          <button data-view="grid" class="${state.view === "grid" ? "on" : ""}" aria-label="Grid" aria-pressed="${state.view === "grid"}">${ICONS.grid}</button>
        </div></div>
    </div>
    <div id="results"></div>
    <p class="storage" id="storage"></p>`;
  fillStorage();
  libraryRows();
  const search = document.getElementById("search");
  search.addEventListener("input", () => { state.search = search.value; libraryRows(); });  // only the lists: the box keeps the keyboard
  view.querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => {
    state.status = b.dataset.status;
    view.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
    libraryRows();
  }));
  view.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => {
    state.view = b.dataset.view;
    localStorage.setItem("hearthsong-view", state.view);
    view.querySelectorAll("[data-view]").forEach(c => { c.classList.toggle("on", c === b); c.setAttribute("aria-pressed", String(c === b)); });
    libraryRows();
  }));
}

function libraryRows() {
  const { songs, memos } = state.data;
  const byCode = new Map(memos.map(m => [m.code, m]));
  const shownSongs = songs
    .filter(s => (!state.status || s.status === state.status) &&
                 (matches(s.title) || matches(s.subtitle) || s.pieces.some(p => matches(byCode.get(p.memo)?.title))))
    .sort((a, b) => a.title.localeCompare(b.title));
  const loose = memos.filter(m => m.song == null && (!state.status || m.status === state.status) && matches(m.title));
  const grid = state.view === "grid";
  const heading = (title, n) => `<h2>${title}<span class="count">${n}</span></h2>`;
  let songsHtml, memosHtml;
  if (grid) {
    const tile = (href, kind, item, meta) => `<a class="tile" href="${href}">${cover(kind, item)}<span class="name">${esc(item.title)}</span><span class="meta">${meta}</span></a>`;
    const metaOf = (secs, status) => [length(secs), STATUS_WORDS[status]].filter(Boolean).join(" · ");
    songsHtml = shownSongs.map(s => tile(`#/song/${s.id}`, "song", s, metaOf(songLength(s, byCode), s.status))).join("");
    memosHtml = loose.map(m => tile(`#/memo/${m.code}`, "memo", m, metaOf(m.length, m.status))).join("");
    songsHtml = songsHtml && `<div class="grid">${songsHtml}</div>`;
    memosHtml = memosHtml && `<div class="grid">${memosHtml}</div>`;
  } else {
    const memoRow = (m, label) => `<a class="row" href="#/memo/${m.code}">${cover("memo", m)}<span class="name">${esc(m.title)}${label ? `<span class="label">${esc(label)}</span>` : ""}</span>
               <span class="meta">${length(m.length)}</span></a>`;
    songsHtml = shownSongs.map(s => {
      const open = state.open.has(s.id);
      const pieces = open ? `<div class="subrows">${s.pieces.map(p => byCode.get(p.memo)).filter(Boolean).map(m => memoRow(m)).join("")}</div>` : "";
      return `<div class="songrow"><button class="fold${open ? " open" : ""}" data-fold="${s.id}" aria-label="${open ? "Hide" : "Show"} its pieces" aria-expanded="${open}" ${s.pieces.length ? "" : "disabled"}>›</button>
        <a class="row" href="#/song/${s.id}">${cover("song", s)}<span class="name">${esc(s.title)}</span><span class="meta">${length(songLength(s, byCode)) || "—"}</span></a></div>${pieces}`;
    }).join("");
    memosHtml = loose.map(m => memoRow(m)).join("");
    songsHtml = songsHtml && `<div class="rows">${songsHtml}</div>`;
    memosHtml = memosHtml && `<div class="rows">${memosHtml}</div>`;
  }
  document.getElementById("results").innerHTML = `
    ${missingSongs()}
    ${!grid && (songsHtml || memosHtml) ? `<div class="ledger-head"><span>Song name</span><span>Length</span></div>` : ""}
    ${songsHtml ? heading("Songs", shownSongs.length) + songsHtml : ""}
    ${memosHtml ? heading("Loose memos", loose.length) + memosHtml : ""}
    ${!songsHtml && !memosHtml ? `<p class="empty">Nothing matches.</p>` : ""}`;
  document.querySelectorAll("[data-fold]").forEach(b => b.addEventListener("click", () => {
    const id = Number(b.dataset.fold);
    if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
    libraryRows();
  }));
  fillCovers(document.getElementById("results"));
}

function songPage(song) {
  if (!song) return notFound();
  pageColour(song.page_color);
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
    return m ? `<div class="piece">${playButton(m)}<a class="row" href="#/memo/${m.code}">${cover("memo", m)}
               <span class="name">${esc(m.title)}${p.label || p.part ? `<span class="label">${esc([p.part, p.label].filter(Boolean).join(" · "))}</span>` : ""}</span>
               <span class="meta">${length(m.length)}</span></a></div>` : "";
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
  const title = esc(song.title);
  view.innerHTML = `
    <article class="page">
      ${editing ? `
      <section class="card"><h2>Song identity</h2>
      <form class="editform" id="songform">
        ${field("title", "Title", song.title, "required")}
        ${field("subtitle", "Subtitle", song.subtitle)}
        <div class="fields">${field("mood", "Mood", song.mood)}${field("genre", "Genre", song.genre)}</div>
        <div class="fields">${field("song_key", "Key", song.song_key)}${field("bpm", "BPM", song.bpm, 'inputmode="numeric"')}${field("stage", "Stage", song.stage)}</div>
        <label class="field"><span>Notes</span><textarea name="notes" rows="5">${esc(song.notes)}</textarea></label>
        <div class="formbuttons"><button class="primary">Done</button><button type="button" id="canceledit">Cancel</button></div>
      </form></section>` : `
      <div class="songtitle"><h1><span class="initial">${title.slice(0, 1)}</span>${title.slice(1)}</h1>
        ${song.subtitle ? `<p class="subtitle">${esc(song.subtitle)}</p>` : ""}</div>
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${song.info ? `<p class="info">${esc(song.info)}</p>` : ""}
      <div class="editrow"><button class="editbtn" id="edit">✎ Edit</button></div>
      ${section("Notes", song.notes ? `<div class="written text">${esc(song.notes)}</div>` : "")}`}
      ${section("Chords", chords)}
      ${section("Pieces", pieces ? `<div class="rows">${pieces}</div>` : "")}
      ${section("Next steps", (steps ? `<ul class="steps">${steps}</ul>` : "") + (editing ? addForm("steps") : ""))}
      ${section("Fragments", fragments + (editing ? addForm("fragments") : ""))}
      ${section("Journal", journal + (editing ? addForm("journal") : ""))}
      ${section("Inspiration", (inspo ? `<div class="inspo">${inspo}</div>` : "") + (editing ? addForm("inspiration") : ""))}
    </article>`;
  fillFiles();
  fillCovers();
  hookPlayButtons();
  hookSongEdits(song);
  if (!state.keepScroll) window.scrollTo(0, 0);
  state.keepScroll = false;
}

function memoPage(memo) {
  if (!memo) return notFound();
  const song = memo.song != null ? state.data.songs.find(s => s.id === memo.song) : null;
  pageColour(song?.page_color);  // a piece's lyrics page takes its song's colour, as on the desktop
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
      <div class="memohead">${cover("memo", memo)}
        <div class="titles"><h1>${esc(memo.title)}</h1>
          ${song ? `<p class="subtitle">from <a href="#/song/${song.id}">${esc(song.title)}</a></p>` : ""}</div>
        <button class="editbtn" id="edit">${editing ? "Done" : "✎ Edit"}</button></div>
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${memo.info ? `<p class="info">${esc(memo.info)}</p>` : ""}
      ${editing ? `<section class="card">${memoEditor(memo)}</section>` : ""}
      <div class="listen">${playButton(memo, true)}<span class="small" id="listen-note">${esc(listenNote(memo))}</span></div>
      ${lines.length || editing ? `<section class="card lyrics"><h2>${memo.lyrics?.edited ? "Lyrics and chords · edited by you" : "Lyrics and chords"}</h2>
        ${editing ? `<button class="wide" id="editlyrics">Edit lyrics and chords</button>` : ""}
        ${hasChords || memo.chords ? `<div class="shift">
          <span class="group">Capo<button data-shift="capo" data-by="-1" aria-label="Capo down">−</button><b id="capo">0</b><button data-shift="capo" data-by="1" aria-label="Capo up">+</button></span>
          <span class="group">Transpose<button data-shift="semi" data-by="-1" aria-label="Transpose down">−</button><b id="semi">0</b><button data-shift="semi" data-by="1" aria-label="Transpose up">+</button></span>
        </div>` : ""}
        <div class="keyline" id="key"></div><div class="sheet" id="sheet"></div></section>`
      : `<p class="empty">No lyrics or chords yet.</p>`}
    </article>`;
  state.shift = { capo: 0, semi: 0 };  // only for looking, like the PC's sheet: never saved
  drawSheet(memo);
  fillCovers();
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

// A chord line and the words under it become one line, each chord sitting over the letter it was over: the words are
// cut where the chords start, so the book faces (not only a typewriter face) keep the chords in place
function pairedLine(chords, words) {
  const marks = [...chords.matchAll(/\S+/g)].map(m => ({ at: m.index, name: m[0] }));
  let html = marks.length && marks[0].at > 0 ? `<span class="seg">${esc(words.slice(0, marks[0].at))}</span>` : "";
  marks.forEach((m, i) => {
    const piece = words.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : undefined);
    const room = `${(m.name.length * 0.55 + 0.45).toFixed(2)}em`;  // a chord longer than its words keeps a space after it
    html += `<span class="seg" style="min-width:${room}"><b class="ch">${esc(m.name)}</b>${esc(piece) || " "}</span>`;
  });
  return html;
}

function drawSheet(memo) {
  const sheet = document.getElementById("sheet");
  if (!sheet) return;
  const { capo, semi } = state.shift;
  document.getElementById("capo") && (document.getElementById("capo").textContent = capo);
  document.getElementById("semi") && (document.getElementById("semi").textContent = semi > 0 ? "+" + semi : semi);
  const key = memo.chords ? [memo.chords.key && `Key ${esc(shiftChords(memo.chords.key, semi))}`,
                             memo.chords.bpm && `${esc(memo.chords.bpm)} BPM`, capo && `capo on ${capo}`].filter(Boolean).join(" · ") : "";
  document.getElementById("key").innerHTML = key;
  const lines = memo.lyrics?.lines || [];
  const timed = (start) => start != null ? ` data-start="${start}"` : "";
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], next = lines[i + 1];
    if (l.chord) {
      const chords = shiftLine(l.text, semi - capo);
      if (next && !next.chord && next.text.trim()) {
        out.push(`<div class="line paired"${timed(next.start ?? l.start)}>${pairedLine(chords, next.text)}</div>`);
        i++;
      } else {
        out.push(`<div class="line chordonly"${timed(l.start)}>${esc(chords)}</div>`);
      }
    } else if (!l.text.trim()) {
      out.push(`<div class="line gap"></div>`);
    } else {
      out.push(`<div class="line"${timed(l.start)}>${esc(l.text)}</div>`);
    }
  }
  sheet.innerHTML = out.join("");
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

const copyZips = new Map();  // key on this phone ("listen:all") → {blob, entries}
const audio = new Audio();
audio.preload = "auto";
const player = { memo: null, url: null, ready: null };

function addCopies(key, blob, entries) {
  copyZips.set(key, { blob, entries });
}

async function dropCopies(key) {
  copyZips.delete(key);
  await unstore(key).catch(() => {});
}

function findCopy(memo) {  // the memo's listening copy on this phone, or null
  for (const { blob, entries } of copyZips.values()) {
    const entry = entries.get(memo.code + ".m4a");
    if (entry) return { blob, entry };
  }
  return null;
}

const onDrive = (memo) => memo.copy ?? !!memo.month;  // the PC made a copy (backups before 2026-12-26 say "month")

function listenNote(memo) {
  if (findCopy(memo)) return "";
  if (!onDrive(memo)) return "No listening copy yet: Hearthsong makes them on the PC while it's open.";
  return `To play it, tap Open and pick ${copyZips.size ? "the newest " : ""}Hearthsong songs.zip (iCloud Drive → Hearthsong).`;
}

function missingSongs() {
  const missing = state.data.memos.filter(m => onDrive(m) && !findCopy(m)).length;
  if (!missing) return "";
  return `<p class="hint">${copyZips.size ? `${missing} song${missing === 1 ? " isn't" : "s aren't"} on this phone yet.` : "Your songs aren't on this phone yet."}
    To play them, tap Open and pick <b>Hearthsong songs.zip</b> in iCloud Drive → Hearthsong.</p>`;
}

function playButton(memo, big = false) {
  const on = player.memo?.code === memo.code && !audio.paused;
  return `<button class="play${big ? " big" : ""}" data-play="${esc(memo.code)}" aria-label="${on ? "Pause" : "Play"} ${esc(memo.title)}"
           ${onDrive(memo) || findCopy(memo) ? "" : "disabled"}>${on ? "❚❚" : "▶"}${big ? `<span>${on ? "Pause" : "Play"}</span>` : ""}</button>`;
}

function hookPlayButtons() {
  view.querySelectorAll("[data-play]").forEach(b => b.addEventListener("click", () => {
    const memo = state.data.memos.find(m => m.code === b.dataset.play);
    if (memo) toggle(memo);
  }));
}

async function prepare(memo) {  // the copy's address set on the player, not playing yet
  if (player.memo?.code === memo.code && player.url) return true;
  const copy = findCopy(memo);
  if (!copy) return false;
  const blob = await Unzip.read(copy.blob, copy.entry, "audio/mp4");
  if (player.url) URL.revokeObjectURL(player.url);
  Object.assign(player, { memo, blob, url: URL.createObjectURL(blob) });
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
  if (!await prepare(memo)) return notice(listenNote(memo));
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
  const pcover = document.getElementById("pcover");
  if (pcover.dataset.code !== memo.code) { pcover.dataset.code = memo.code; pcover.innerHTML = cover("memo", memo); fillCovers(pcover); }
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

const sound = { speed: 100, reverb: 0, keepPitch: true, ctx: null, room: null, wet: null,
                of: null, buffer: null,   // the memo whose samples the reverb has, and those samples
                nextAt: 0, nextPos: 0,    // the next grain: when it sounds, and where in the song it's from
                lastFrom: null };         // where the grain before it really started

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

// The song itself always plays straight from the player, at any speed. Only the echo is made here, beside it, from the
// song's own samples. Sending the player's sound through Web Audio instead goes silent on iPhones once the speed isn't
// 100% (WebKit bug 221334), and it stopped the song when the screen locked.
const GRAIN = 0.12, HOP = 0.06;  // seconds: short overlapping pieces, so slower doesn't have to sound lower
const ECHO_RATE = 24000;         // samples a second: plenty for an echo, and half the memory

function reverbGraph() {  // made the first time reverb is turned up
  if (sound.ctx) return true;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return false;
  const ctx = new Context();
  const wet = ctx.createGain(), room = ctx.createConvolver();
  room.buffer = roomSound(ctx);
  room.connect(wet).connect(ctx.destination);
  Object.assign(sound, { ctx, room, wet });
  setInterval(feedReverb, 100);
  return true;
}

async function reverbSamples() {  // the playing memo's samples, read once
  const { memo, blob } = player;
  if (!memo || !blob || sound.of === memo.code) return;
  Object.assign(sound, { of: memo.code, buffer: null });
  try {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buffer = await new Offline(1, 1, ECHO_RATE).decodeAudioData(await blob.arrayBuffer());
    if (sound.of === memo.code) sound.buffer = buffer;
  } catch (e) {
    if (sound.of === memo.code) notice(`No reverb for ${memo.title}: ${e.message || e.name}`);
  }
}

function feedReverb() {  // keeps the echo a moment ahead of the song, wherever it is and whatever its speed
  const { ctx } = sound;
  if (!sound.reverb || audio.paused) { sound.nextAt = 0; return; }
  if (ctx.state !== "running") { sound.nextAt = 0; ctx.resume().catch(() => {}); return; }
  if (!sound.buffer || sound.of !== player.memo?.code) { sound.nextAt = 0; reverbSamples(); return; }
  const now = ctx.currentTime, rate = audio.playbackRate, songAt = (when) => audio.currentTime + (when - now) * rate;
  if (sound.nextAt < now || Math.abs(sound.nextPos - songAt(sound.nextAt)) > 0.12) {  // just started, or the song jumped
    sound.nextAt = now + 0.03;
    sound.nextPos = songAt(sound.nextAt);
    sound.lastFrom = null;
  }
  for (; sound.nextAt < now + 0.35; sound.nextAt += HOP, sound.nextPos += HOP * rate) grain(sound.nextAt, sound.nextPos, rate);
}

// Slowed at the same pitch, a piece starts up to 12 ms off, where its waves line up with the piece it overlaps: otherwise
// the two partly cancel out and the echo sounds thin.
function lineUp(from) {
  const data = sound.buffer.getChannelData(0), rate = sound.buffer.sampleRate;
  const want = Math.round((sound.lastFrom + HOP) * rate), near = Math.round(from * rate);
  const reach = Math.round(0.012 * rate), length = Math.round(0.025 * rate);
  if (near - reach < 0 || Math.max(want, near + reach) + length >= data.length) return from;
  let best = 0, bestScore = -Infinity;
  for (let shift = -reach; shift <= reach; shift++) {
    let match = 0, power = 1e-9;
    for (let i = 0; i < length; i += 3) {
      const v = data[near + shift + i];
      match += v * data[want + i];
      power += v * v;
    }
    const score = match / Math.sqrt(power);
    if (score > bestScore) { bestScore = score; best = shift; }
  }
  return (near + best) / rate;
}

function grain(at, from, rate) {
  const { ctx, buffer, room } = sound;
  if (from < 0 || from >= buffer.duration) return;
  if (sound.keepPitch && rate !== 1 && sound.lastFrom !== null) from = lineUp(from);
  sound.lastFrom = from;
  const piece = ctx.createBufferSource(), fade = ctx.createGain();
  piece.buffer = buffer;
  piece.playbackRate.value = sound.keepPitch ? 1 : rate;
  fade.gain.setValueAtTime(0, at);
  fade.gain.linearRampToValueAtTime(1, at + HOP);
  fade.gain.linearRampToValueAtTime(0, at + GRAIN);
  piece.connect(fade).connect(room);
  piece.start(at, from);
  piece.stop(at + GRAIN);
}

function setReverb(amount) {
  sound.reverb = amount;
  document.getElementById("reverb").value = amount;
  document.getElementById("reverbv").textContent = amount;
  document.getElementById("reverbnote").hidden = !amount;
  if (!amount) Object.assign(sound, { of: null, buffer: null });  // the samples' memory given back
  if (!amount && !sound.ctx) return;
  if (!reverbGraph()) return notice("This phone's browser can't add reverb.");
  if (sound.ctx.state !== "running") sound.ctx.resume().catch(() => {});  // inside the tap: iPhones ask that
  const mix = amount / 100;
  sound.wet.gain.value = 0.9 * mix / (1 - 0.35 * mix);  // the song stays as loud; the echo rises against it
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
    for (const key of (await storedKeys()).map(String).filter(k => k.startsWith("listen:"))) {
      try {
        const zip = await stored(key);
        addCopies(key, zip, await Unzip.entries(zip));
      } catch (e) {
        notice("The songs on this phone couldn't be read. Tap Open and pick Hearthsong songs.zip again.");
      }
    }
    const blob = await stored("backup");
    if (blob) await load(blob);
  } catch (e) {
    notice(`The saved backup couldn't be read: ${e.message} Tap Open to pick it again.`);
  }
  render();
});
