// Hearthsong on the iPhone: stage 3 of PHONE_COMPANION_PLAN.md (in the Hearthsong folder).
// Opens the file Hearthsong writes into iCloud Drive on every close (Hearthsong phone.zip; the full backup works too), keeps it on
// the phone (IndexedDB) so it works offline, and shows the library and full song pages. Read-only for now.
// Stage 4: the listening copies (Hearthsong songs.zip, all in one) play here, with the lyrics lighting up along.
"use strict";

const FORMAT = 1;  // the newest phone.json this page understands (phone.py PHONE_FORMAT)
const STATUSES = ["concept", "draft", "in progress", "polishing", "finished"];
const STATUS_COLORS = { concept: "#ece4d2", draft: "#6fc04f", "in progress": "#3d8bd8", polishing: "#a066d6", finished: "#e8862f" };
const KINDS = { chords: "Chords", melody: "Melody", riff: "Riff", thought: "Thought", voice: "Voice clip" };

const state = { data: null, base: null, changes: [], editing: null, zip: null, entries: null, urls: new Map(), search: "", statuses: new Set(), minStars: 0, panel: null };
const view = document.getElementById("view");
const scroller = document.getElementById("scroller");  // the page scrolls in here, not the window (style.css says why)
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

function section(title, body) {  // one of a page's sections: its name over a thin rule
  return body ? `<section class="card"><h2>${esc(title)}</h2>${body}</section>` : "";
}

// --- The desktop's look: page colours, covers ---------------------------------------------------------------

// A song's page colour by night (theme.py PAGE_NIGHT with its night palette, PAGE_PALETTES): ground, accent (chords,
// play buttons), the line being sung, ink, faint ink, rules; last its day colour, for a cover that is only a letter
const PAGE = {
  deeper: ["#2f2719", "#d9907c", "#513c2d", "#ddceb9", "#a99c89", "#7c5646", "#d6bf8f"],
  leather: ["#33251a", "#dbb776", "#55422c", "#ddd0b9", "#aa9d89", "#7f6743", "#5b3d24"],
  oxblood: ["#36191a", "#dbb776", "#57392c", "#ddd0b9", "#ab9989", "#806043", "#5a1f1a"],
  slate: ["#23282f", "#e0957a", "#493e3e", "#ddceb9", "#a59c90", "#785951", "#38414d"],
  moss: ["#262d21", "#daad76", "#4a4732", "#ddd0b9", "#a69f8b", "#776747", "#3e4a33"],
  charcoal: ["#262321", "#da9276", "#4a3932", "#ddceb9", "#a69b8b", "#775547", "#2a2622"],
  midnight: ["#1a2133", "#dbb776", "#413f40", "#ddd0b9", "#a29c91", "#716451", "#1f2a44"],
  indigo: ["#1d1e36", "#dbb776", "#433d43", "#ddd0b9", "#a39b92", "#726353", "#2c2f5e"],
  brick: ["#3a1d18", "#e3c27e", "#5c3e2c", "#ddd1b9", "#ac9b89", "#866746", "#7d2e24"],
  smoke: ["#283039", "#e7cf97", "#474948", "#ded2bb", "#a7a194", "#7e7863", "#536474"],
  bottle: ["#1b3024", "#dbb776", "#414b34", "#ddd0b9", "#a3a08c", "#716d49", "#1f3a2b"],
  burgundy: ["#351a24", "#dbb776", "#563934", "#ddd0b9", "#ab998c", "#806149", "#4a1626"],
  aubergine: ["#2c1e31", "#dbb776", "#4f3d3f", "#ddd0b9", "#a89b90", "#7b6350", "#3a2440"],
  walnut: ["#2e231b", "#dbb776", "#51412d", "#ddd0b9", "#a89c8a", "#7c6644", "#3d2b1f"],
  prussian: ["#1a2a36", "#daad76", "#404443", "#ddd0b9", "#a29e92", "#706553", "#1c3040"],
  teal: ["#1a3231", "#dbb776", "#3d4a3d", "#ddd0b9", "#a2a190", "#716e50", "#1d3f3e"],
  sepia: ["#36291c", "#e3c27e", "#55452e", "#ddd1b9", "#ab9f8a", "#846e48", "#6b4e33"],
  olive: ["#2f2f1e", "#dbb776", "#4e472e", "#ddd0b9", "#a9a08a", "#7c6c46", "#4a4a2c"],
  ash: ["#2b2a28", "#da9276", "#4e3f38", "#ddceb9", "#a89d8e", "#7a594b", "#4a4744"],
  gold: ["#3a3019", "#e09a7c", "#58432b", "#ddcfb9", "#ac9f89", "#856046", "#c8a865"],
};
const GROUNDS = Object.entries(PAGE).filter(([key]) => key !== "deeper" && key !== "gold").map(([, p]) => p[6]);  // a cream letter reads on them

function pageColour(key) {  // the page takes a song's colour, or stays the dark ground
  const p = PAGE[key];
  document.body.classList.toggle("paged", !!p);
  const names = ["--page", "--page-accent", "--page-lit", "--page-ink", "--page-faint", "--page-rule"];
  const root = document.documentElement.style;
  names.forEach((name, i) => p ? root.setProperty(name, p[i]) : root.removeProperty(name));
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
  const tint = kind === "song" ? (PAGE[item.page_color]?.[6] || GROUNDS[seeded(item.id) % GROUNDS.length])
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

// The title bar's own buttons for this page (Open is always there)
function setActions(html) { document.getElementById("actions").innerHTML = html; }

function render() {
  const data = state.data;
  const [, kind, id] = location.hash.split("/");
  const back = document.getElementById("back");
  back.hidden = !kind || !data || kind === "embers";  // Embers is a page beside the library, with its own tab
  back.setAttribute("aria-label", trail.length > 1 ? "Back" : "Library");
  document.getElementById("wordmark").hidden = !back.hidden;
  setActions("");
  updatePending();
  pageColour(null);
  if (!data) return welcome();
  updateBar();
  if (kind === "song") return songPage(data.songs.find(s => String(s.id) === id));
  if (kind === "memo") return memoPage(data.memos.find(m => m.code === id));
  if (kind === "embers") return embersPage();
  library();
  scroller.scrollTo(0, state.scroll || 0);
}

function welcome() {
  view.innerHTML = `
    <div class="welcome">
      <img src="icons/icon-192.png" alt="" width="76" height="76">
      <h1>Hearthsong</h1>
      <p>Tap <b>Open</b>, then go to <b>iCloud Drive → Hearthsong</b> and pick <b>Hearthsong phone.zip</b>.
        To play your songs, open <b>Hearthsong songs.zip</b> next to it too.</p>
      <label class="primary" for="picker">Open</label>
      <p class="small">Hearthsong writes them on your PC. Once opened, they stay on this phone and work offline.</p>
    </div>`;
}

function matches(text) {
  return !state.search || String(text || "").toLowerCase().includes(state.search.toLowerCase());
}

// One set of line icons: the desktop's own drawings (icons.py), and a few more in the same line
const ICONS = {
  search: `<path d="M13.4 8.6C13.4 11.2 11.2 13.4 8.6 13.4C6 13.4 3.8 11.2 3.8 8.6C3.8 6 6 3.8 8.6 3.8C11.2 3.8 13.4 6 13.4 8.6M12.2 12.2L16.8 16.8"/>`,
  quill: `<path d="M3.6 17.2C7 11 11 6 17.2 2.4C15.6 7.6 12 12 6 14.4M3.6 17.2L2.4 18.8M8.4 12L10.4 12.8M10.4 9.8L12.4 10.6M12.4 7.6L14.4 8.4"/>`,
  sound: `<path d="M4.8 2.8L4.8 17.2M10 2.8L10 17.2M15.2 2.8L15.2 17.2"/><path class="f" d="M6.6 12.4C6.6 13.4 5.8 14.2 4.8 14.2C3.8 14.2 3 13.4 3 12.4C3 11.4 3.8 10.6 4.8 10.6C5.8 10.6 6.6 11.4 6.6 12.4M11.8 6.4C11.8 7.4 11 8.2 10 8.2C9 8.2 8.2 7.4 8.2 6.4C8.2 5.4 9 4.6 10 4.6C11 4.6 11.8 5.4 11.8 6.4M17 10.8C17 11.8 16.2 12.6 15.2 12.6C14.2 12.6 13.4 11.8 13.4 10.8C13.4 9.8 14.2 9 15.2 9C16.2 9 17 9.8 17 10.8"/>`,
  save: `<path d="M2.8 12L2.8 17.2L17.2 17.2L17.2 12M10 2.4L10 13.2M6.4 9.6L10 13.2L13.6 9.6"/>`,
  check: `<path d="M3.2 10.4L8 15.2L17.2 4.8"/>`,
  filter: `<path d="M3 5H17M5.8 10H14.2M8.4 15H11.6"/>`,
  sort: `<path d="M6.5 3.5V16.5M3.5 13.5L6.5 16.5L9.5 13.5M13.5 16.5V3.5M10.5 6.5L13.5 3.5L16.5 6.5"/>`,
  list: `<path d="M7.5 5H17M7.5 10H17M7.5 15H17M3 5h1M3 10h1M3 15h1"/>`,
  grid: `<path d="M3 3h5.5v5.5H3zM11.5 3H17v5.5h-5.5zM3 11.5h5.5V17H3zM11.5 11.5H17V17h-5.5z"/>`,
  play: `<path class="f" d="M6 3.5L16.5 10L6 16.5Z"/>`,
  pause: `<path class="f" d="M5 4h3.4v12H5zM11.6 4H15v12h-3.4z"/>`,
  chevron: `<path d="M7.5 4L13.5 10L7.5 16"/>`,
  back10: `<path d="M13.4 4.1C12.4 3.5 11.2 3.2 10 3.2C6.2 3.2 3.2 6.2 3.2 10C3.2 13.8 6.2 16.8 10 16.8C13.3 16.8 16.1 14.4 16.7 11.2M10.6 3.7L13.4 4.1L13 6.9"/><text x="10" y="12.6" text-anchor="middle">10</text>`,
  box: `<path d="M3.5 5a1.5 1.5 0 0 1 1.5-1.5h10a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-10a1.5 1.5 0 0 1-1.5-1.5z"/>`,
  ticked: `<path d="M3.5 5a1.5 1.5 0 0 1 1.5-1.5h10a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-10a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M6.5 10.3L9 12.8L13.6 7.4"/>`,
};
const icon = (name) => `<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">${ICONS[name]}</svg>`;
state.view = localStorage.getItem("hearthsong-view") === "grid" ? "grid" : "list";
state.open = new Set();  // songs folded open in the list
const SORTS = { newest: "Newest", title: "A–Z", longest: "Longest" };
state.sort = SORTS[localStorage.getItem("hearthsong-sort")] ? localStorage.getItem("hearthsong-sort") : "newest";

// What the Filter button lets through: any of the picked statuses, and at least so many stars
const passes = (item) => (!state.statuses.size || state.statuses.has(item.status)) && (item.rating || 0) >= state.minStars;
const filterCount = () => state.statuses.size + (state.minStars ? 1 : 0);

// The Filter and Sort buttons, and under them the choices of the one that's open
function drawTools() {
  const n = filterCount(), box = document.getElementById("filtersort");
  const chip = (attr, on, words) => `<button class="chip${on ? " on" : ""}" ${attr} aria-pressed="${on}">${words}</button>`;
  const starWords = (k) => k === 0 ? "Any" : k === 5 ? "★ 5" : `★ ${k}+`;
  const panels = {
    filter: () => `
      <div class="small">Status</div><div class="chips wrap">${STATUSES.map(s => chip(`data-status="${esc(s)}"`, state.statuses.has(s), dot(s) + STATUS_WORDS[s])).join("")}</div>
      <div class="small">Stars</div><div class="chips wrap">${[0, 1, 2, 3, 4, 5].map(k => chip(`data-min="${k}"`, state.minStars === k, starWords(k))).join("")}</div>
      ${n ? `<button class="link" id="clearfilter">Clear filter</button>` : ""}`,
    sort: () => `<div class="chips wrap">${Object.entries(SORTS).map(([k, words]) => chip(`data-sort="${k}"`, state.sort === k, words)).join("")}</div>`,
  };
  const button = (name, on, words) => `<button class="tool${on ? " on" : ""}" data-panel="${name}" aria-expanded="${state.panel === name}" aria-controls="toolpanel">${icon(name)}<span>${words}</span></button>`;
  box.innerHTML = `
    <div class="toolline">${button("filter", n > 0, n ? `Filter · ${n}` : "Filter")}${button("sort", false, `Sort · ${SORTS[state.sort]}`)}</div>
    <div class="toolpanel" id="toolpanel" ${state.panel ? "" : "hidden"}>${state.panel ? panels[state.panel]() : ""}</div>`;
  const on = (selector, act) => box.querySelectorAll(selector).forEach(b => b.addEventListener("click", () => {
    act(b.dataset);
    drawTools();
  }));
  on("[data-panel]", d => { state.panel = state.panel === d.panel ? null : d.panel; });
  on("[data-status]", d => { if (!state.statuses.delete(d.status)) state.statuses.add(d.status); libraryRows(); });
  on("[data-min]", d => { state.minStars = Number(d.min); libraryRows(); });
  on("#clearfilter", () => { state.statuses.clear(); state.minStars = 0; libraryRows(); });
  on("[data-sort]", d => {
    state.sort = d.sort;
    localStorage.setItem("hearthsong-sort", d.sort);
    state.panel = null;  // one pick is all there is to do here
    libraryRows();
  });
}

function library() {
  const { memos, saved, save } = state.data;
  const total = memos.reduce((t, m) => t + (m.length || 0), 0);
  view.innerHTML = `
    ${pageTabs("library")}
    <div class="tools">
      <div class="searchline" id="searchline" ${state.search ? "" : "hidden"}>
        <input type="search" id="search" placeholder="Search songs and memos" value="${esc(state.search)}" autocomplete="off" aria-label="Search songs and memos"></div>
      <div id="filtersort"></div>
    </div>
    <div id="results"></div>
    <p class="storage">${memos.length} ${memos.length === 1 ? "memo" : "memos"} · ${totalWords(total)}<br>Saved ${when(saved)} · save ${save}<br><span id="storage"></span></p>`;
  setActions(`<button id="find" aria-label="Search" aria-controls="searchline">${icon("search")}</button><button id="viewmode"></button>`);
  fillStorage();
  drawTools();
  libraryRows();
  const search = document.getElementById("search"), line = document.getElementById("searchline"), find = document.getElementById("find");
  search.addEventListener("input", () => { state.search = search.value; libraryRows(); });  // only the lists: the box keeps the keyboard
  find.setAttribute("aria-expanded", String(!line.hidden));
  find.addEventListener("click", () => {  // open it ready to type; closing it shows everything again
    line.hidden = !line.hidden;
    find.setAttribute("aria-expanded", String(!line.hidden));
    if (!line.hidden) return search.focus();
    if (state.search) { state.search = search.value = ""; libraryRows(); }
  });
  const mode = document.getElementById("viewmode");
  const drawMode = () => {  // the button shows the view it changes to
    const other = state.view === "list" ? "grid" : "list";
    mode.innerHTML = icon(other);
    mode.setAttribute("aria-label", other === "grid" ? "Show as a grid" : "Show as a list");
  };
  drawMode();
  mode.addEventListener("click", () => {
    state.view = state.view === "list" ? "grid" : "list";
    localStorage.setItem("hearthsong-view", state.view);
    drawMode();
    libraryRows();
  });
}

function libraryRows() {
  const { songs, memos } = state.data;
  const byCode = new Map(memos.map(m => [m.code, m]));
  const newest = (s) => s.pieces.reduce((d, p) => { const own = byCode.get(p.memo)?.date || ""; return own > d ? own : d; }, "");  // a song is as new as its newest piece
  const byTitle = (a, b) => a.title.localeCompare(b.title);
  const inOrder = (items, dateOf, lengthOf) => items.sort((a, b) =>
    (state.sort === "newest" ? dateOf(b).localeCompare(dateOf(a)) : state.sort === "longest" ? lengthOf(b) - lengthOf(a) : 0) || byTitle(a, b));
  const shownSongs = inOrder(songs
    .filter(s => passes(s) &&
                 (matches(s.title) || matches(s.subtitle) || s.pieces.some(p => matches(byCode.get(p.memo)?.title)))), newest, s => songLength(s, byCode));
  const loose = inOrder(memos.filter(m => m.song == null && passes(m) && matches(m.title)), m => m.date || "", m => m.length || 0);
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
    const memoRow = (m, label) => `<a class="row" href="#/memo/${m.code}">${cover("memo", m)}<span class="name">${esc(m.title)}${label ? `<span class="label">${label}</span>` : ""}</span>
               <span class="meta">${length(m.length)}</span></a>`;
    const said = (status, more) => [status && dot(status) + STATUS_WORDS[status], more].filter(Boolean).join(" · ");
    songsHtml = shownSongs.map(s => {
      const open = state.open.has(s.id);
      const pieces = open ? `<div class="subrows">${s.pieces.map(p => byCode.get(p.memo)).filter(Boolean).map(m => memoRow(m, said(m.status))).join("")}</div>` : "";
      const count = s.pieces.length ? `${s.pieces.length} piece${s.pieces.length === 1 ? "" : "s"}` : "";
      const label = said(s.status, count);
      return `<div class="songrow"><a class="row" href="#/song/${s.id}">${cover("song", s)}<span class="name">${esc(s.title)}${label ? `<span class="label">${label}</span>` : ""}</span><span class="meta">${length(songLength(s, byCode))}</span></a>
        <button class="fold${open ? " open" : ""}" data-fold="${s.id}" aria-label="${open ? "Hide" : "Show"} its pieces" aria-expanded="${open}" ${s.pieces.length ? "" : "disabled"}>${icon("chevron")}</button></div>${pieces}`;
    }).join("");
    memosHtml = loose.map(m => memoRow(m, said(m.status))).join("");
    songsHtml = songsHtml && `<div class="rows">${songsHtml}</div>`;
    memosHtml = memosHtml && `<div class="rows">${memosHtml}</div>`;
  }
  document.getElementById("results").innerHTML = `
    ${missingSongs()}
    ${songsHtml ? heading("Songs", shownSongs.length) + songsHtml : ""}
    ${memosHtml ? heading("Loose memos", loose.length) + memosHtml : ""}
    ${!songsHtml && !memosHtml ? `<p class="empty">${filterCount() && !state.search ? "No songs with this status or stars yet." : "Nothing matches."}</p>` : ""}`;
  document.querySelectorAll("[data-fold]").forEach(b => b.addEventListener("click", () => {
    const id = Number(b.dataset.fold);
    if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
    libraryRows();
  }));
  fillCovers(document.getElementById("results"));
}

// The song page's Lyrics section, as on the desktop: one piece's words at a time, without the chords; no section when no
// piece has any. lyrics_section names the pieces with real words (a phone file from before 2026-12-27 doesn't have it).
state.lyricsOpen = false;
state.reading = new Map();  // song id -> the piece whose lyrics are open
function pieceWords(memo) {
  const words = [];
  for (const l of memo.lyrics?.lines || []) {
    if (l.chord) continue;
    if (l.text.trim()) words.push(l.text.trim());
    else if (words.length && words[words.length - 1]) words.push("");
  }
  while (words.length && !words[words.length - 1]) words.pop();
  return words;
}

function piecesWithWords(song, byCode) {
  return song.pieces.map(p => ({ p, m: byCode.get(p.memo) })).filter(({ m }) => m && pieceWords(m).length &&
    (!song.lyrics_section || song.lyrics_section.includes(m.code) || m.lyrics.edited));
}

const readNow = (song, pieces) => pieces.find(({ m }) => m.code === state.reading.get(song.id)) || pieces[0];

function firstWords(song, byCode) {
  const now = readNow(song, piecesWithWords(song, byCode));
  return now ? pieceWords(now.m).filter(Boolean).slice(0, 2).join(" / ") : "";
}

function songLyrics(song, byCode) {
  const pieces = piecesWithWords(song, byCode), now = readNow(song, pieces);
  const pick = pieces.length > 1 ? `<label class="field"><span>From</span><select id="readpiece">${pieces.map(({ p, m }) =>
    `<option value="${esc(m.code)}"${m === now.m ? " selected" : ""}>${esc(p.label || m.title)}</option>`).join("")}</select></label>` : "";
  if (!state.lyricsOpen) return "";
  return `${pick}<div class="written text">${esc(pieceWords(now.m).join("\n"))}</div>
    <button class="wide" data-editwords="${esc(now.m.code)}">Edit lyrics</button>`;
}

// Minimized each time the page opens, as on the desktop (the user, 2026-12-27): its heading, with the first words, opens it
function lyricsSection(song, byCode) {
  const first = firstWords(song, byCode);
  if (!first) return "";
  const open = state.lyricsOpen;
  return `<section class="card"><h2><button class="unfold${open ? " open" : ""}" id="unfoldlyrics" aria-expanded="${open}">Lyrics<span class="first">${open ? "" : esc(first)}</span>${icon("chevron")}</button></h2>${songLyrics(song, byCode)}</section>`;
}

function hookSongLyrics(song) {
  document.getElementById("unfoldlyrics")?.addEventListener("click", () => { state.lyricsOpen = !state.lyricsOpen; state.keepScroll = true; render(); });
  const pick = document.getElementById("readpiece");
  if (pick) pick.addEventListener("change", () => { state.reading.set(song.id, pick.value); state.keepScroll = true; render(); });
  const edit = view.querySelector("[data-editwords]");
  if (edit) edit.addEventListener("click", () => {  // the piece's own lyrics page, ready to edit
    state.editing = "lyrics:" + edit.dataset.editwords;
    location.hash = "#/memo/" + edit.dataset.editwords;
  });
}

function songPage(song) {
  if (!song) return notFound();
  pageColour(song.page_color);
  const editing = state.editing === "song:" + song.id;
  const byCode = new Map(state.data.memos.map(m => [m.code, m]));
  const facts = [
    song.status && `${dot(song.status)}${STATUS_WORDS[song.status]}`, song.rating && stars(song.rating),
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
      aria-label="${s.done ? "Untick" : "Tick"}">${icon(s.done ? "ticked" : "box")}</button><span>${esc(s.text)}${isNew(s) ? newTag : ""}</span>${removeButton(s, editing)}</li>`).join("");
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
      <div class="songtitle"><h1>${title}</h1>
        ${song.subtitle ? `<p class="subtitle">${esc(song.subtitle)}</p>` : ""}</div>
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${song.info ? `<p class="info">${esc(song.info)}</p>` : ""}
      ${section("Notes", song.notes ? `<div class="written text">${esc(song.notes)}</div>` : "")}`}
      ${editing ? "" : lyricsSection(song, byCode)}
      ${section("Chords", chords)}
      ${section("Pieces", pieces ? `<div class="rows">${pieces}</div>` : "")}
      ${section("Next steps", (steps ? `<ul class="steps">${steps}</ul>` : "") + (editing ? addForm("steps") : ""))}
      ${section("Fragments", fragments + (editing ? addForm("fragments") : ""))}
      ${section("Journal", journal + (editing ? addForm("journal") : ""))}
      ${section("Inspiration", (inspo ? `<div class="inspo">${inspo}</div>` : "") + (editing ? addForm("inspiration") : ""))}
    </article>`;
  if (!editing) setActions(`<button id="edit" aria-label="Edit">${icon("quill")}</button>`);
  fillFiles();
  fillCovers();
  hookPlayButtons();
  hookSongEdits(song);
  hookSongLyrics(song);
  if (!state.keepScroll) scroller.scrollTo(0, 0);
  state.keepScroll = false;
}

function memoPage(memo) {
  if (!memo) return notFound();
  const song = memo.song != null ? state.data.songs.find(s => s.id === memo.song) : null;
  pageColour(song?.page_color);  // a piece's lyrics page takes its song's colour, as on the desktop
  const facts = [
    memo.status && `${dot(memo.status)}${STATUS_WORDS[memo.status]}`, memo.rating && stars(memo.rating),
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
          ${song ? `<p class="subtitle">from <a href="#/song/${song.id}">${esc(song.title)}</a></p>` : ""}</div></div>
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
  setActions(`<button id="edit" aria-label="${editing ? "Done" : "Edit"}" class="${editing ? "on" : ""}">${icon(editing ? "check" : "quill")}</button>`);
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
  if (!state.keepScroll) scroller.scrollTo(0, 0);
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
  return `To play it, tap Open (top right) and pick ${copyZips.size ? "the newest " : ""}Hearthsong songs.zip (iCloud Drive → Hearthsong).`;
}

function missingSongs() {
  const missing = state.data.memos.filter(m => onDrive(m) && !findCopy(m)).length;
  if (!missing) return "";
  return `<p class="hint">${copyZips.size ? `${missing} song${missing === 1 ? " isn't" : "s aren't"} on this phone yet.` : "Your songs aren't on this phone yet."}
    To play them, tap Open (top right) and pick <b>Hearthsong songs.zip</b> in iCloud Drive → Hearthsong.</p>`;
}

function playButton(memo, big = false) {
  const on = player.memo?.code === memo.code && !audio.paused;
  return `<button class="play${big ? " big" : ""}" data-play="${esc(memo.code)}" aria-label="${on ? "Pause" : "Play"} ${esc(memo.title)}"
           ${onDrive(memo) || findCopy(memo) ? "" : "disabled"}>${icon(on ? "pause" : "play")}${big ? `<span>${on ? "Pause" : "Play"}</span>` : ""}</button>`;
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

function showIcon(button, name) {  // changes a button's icon, only when it's another one
  if (button.dataset.icon === name) return;
  button.dataset.icon = name;
  button.querySelector("svg").outerHTML = icon(name);
}

const fill = (slider) => slider.style.setProperty("--fill", `${(slider.value - slider.min) / (slider.max - slider.min) * 100}%`);  // the part before the knob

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
  showIcon(document.getElementById("pplay"), audio.paused ? "play" : "pause");
  document.getElementById("pplay").setAttribute("aria-label", audio.paused ? "Play" : "Pause");
  const duration = isFinite(audio.duration) ? audio.duration : (memo.length || 0);
  if (!seeking) seek.value = duration ? Math.round(audio.currentTime / duration * 1000) : 0;
  fill(seek);
  document.getElementById("ptime").textContent = `${clock(audio.currentTime)} / ${clock(duration)}`;
  view.querySelectorAll("[data-play]").forEach(b => {
    const on = b.dataset.play === memo.code && !audio.paused;
    showIcon(b, on ? "pause" : "play");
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
  fill(seek);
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
    if (box.top < top || box.bottom > bottom) scroller.scrollBy({ top: box.top - (top + bottom) / 2 + box.height / 2, behavior: "smooth" });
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
  fill(document.getElementById("speed"));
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
  fill(document.getElementById("reverb"));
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
  document.getElementById("psoundv").textContent = sound.speed !== 100 ? `${sound.speed}%` : "";
  button.setAttribute("aria-label", !on ? "Slow and reverb" : `Slow and reverb: ${sound.speed}%, reverb ${sound.reverb}`);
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
  scroller.style.paddingBottom = bar.hidden ? "" : `${bar.offsetHeight + 24}px`;
}).observe(bar);
document.getElementById("speed").addEventListener("input", (e) => { setSpeed(Number(e.target.value)); updateSoundButton(); });
document.getElementById("keeppitch").addEventListener("change", (e) => setKeepPitch(e.target.checked));
document.getElementById("reverb").addEventListener("input", (e) => { setReverb(Number(e.target.value)); updateSoundButton(); });
document.getElementById("slowed").addEventListener("click", () => { setSpeed(80); setReverb(50); updateSoundButton(); });  // the PC's starter preset
document.getElementById("plain").addEventListener("click", () => { setSpeed(100); setReverb(0); updateSoundButton(); });
// a new memo's address resets the speed on some phones: put it back once it's loaded
audio.addEventListener("loadedmetadata", () => { audio.playbackRate = sound.speed / 100; setKeepPitch(sound.keepPitch); });
setKeepPitch(true);
fill(document.getElementById("speed"));
fill(document.getElementById("reverb"));

// --- Start -------------------------------------------------------------------------------------------------

document.getElementById("back").addEventListener("click", () => { if (trail.length > 1) history.back(); else location.hash = ""; });
window.addEventListener("hashchange", () => {
  state.lyricsOpen = false;
  if (!location.hash.includes("/")) trail.length = 0;
  else if (trail[trail.length - 2] === location.hash) trail.pop();
  else trail.push(location.hash);
  if (!location.hash.includes("/")) state.scroll = state.lastLibraryScroll || 0;
  render();
});
scroller.addEventListener("scroll", () => { if (!location.hash.includes("/")) state.lastLibraryScroll = scroller.scrollTop; }, { passive: true });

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
