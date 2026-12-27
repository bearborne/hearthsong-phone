// Phone edits (stages 6–9 of PHONE_COMPANION_PLAN.md): change a song page, a memo's status and stars, its lyrics;
// add steps, fragments, journal entries, quotes, pictures and audio. Every change is kept on the phone (IndexedDB)
// and shown at once; "Send changes" puts them in one zip for the PC (iCloud Drive → Hearthsong → Changes), which
// applies them when Hearthsong opens. A change is forgotten here once a backup says the PC has it.
"use strict";

const SONG_FIELDS = ["title", "subtitle", "mood", "genre", "song_key", "bpm", "stage", "notes"];
const FIELD_NAMES = { title: "Title", subtitle: "Subtitle", mood: "Mood", genre: "Genre", song_key: "Key", bpm: "BPM",
                      stage: "Stage", notes: "Notes", status: "Status", rating: "Stars", lyrics: "Lyrics" };
const AUDIO_TYPES = ["m4a", "mp3", "wav", "aac", "caf", "aif", "aiff", "flac", "ogg"];
const newTag = `<span class="newtag">from this phone</span>`;
const isNew = (item) => typeof item.id === "string" && item.id.startsWith("new-");
// in Edit, something added here and not sent yet can be taken back
const removeButton = (item, editing) => editing && isNew(item) && item.unsent
  ? `<button class="link remove" data-remove="${esc(item.id.slice(4))}">Remove</button>` : "";
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, "").slice(0, 16);

// --- What the page shows: the backup with this phone's changes on top ------------------------------------

function refreshData() {
  state.data = state.base ? overlay(state.base, state.changes) : null;
}

function overlay(base, changes) {
  const data = structuredClone(base);
  const songs = new Map(data.songs.map(s => [s.id, s]));
  const memos = new Map(data.memos.map(m => [m.code, m]));
  const lists = (song) => ({ steps: song.next_steps, fragments: song.fragments, journal: song.journal, inspiration: song.inspiration });
  for (const c of changes) {
    const song = songs.get(c.song), memo = memos.get(c.memo);
    if (c.type === "song" && song) song[c.field] = c.to;
    else if (c.type === "tick" && song) { const step = song.next_steps.find(i => i.id === c.item); if (step) step.done = c.to; }
    else if (c.type === "add" && song) {
      lists(song)[c.section]?.push({ id: "new-" + c.id, kind: c.kind, text: c.text ?? null, label: c.label ?? null,
                                     file: c.file ? "phone:" + c.file : null, done: !!c.done, made: c.at, unsent: !c.sent });
    }
    else if (c.type === "memo" && memo) memo[c.field] = c.to;
    else if (String(c.type).startsWith("ember")) overlayEmber(data, songs, c);
    else if (c.type === "lyrics" && memo) memo.lyrics = { edited: true, lines: linesFrom(c.to, memo.lyrics?.lines || []) };
  }
  for (const song of data.songs) {  // a song shows its best piece's status and stars, as on the PC
    const pieces = song.pieces.map(p => memos.get(p.memo)).filter(Boolean);
    const statuses = pieces.map(m => m.status).filter(s => STATUSES.includes(s));
    const ratings = pieces.map(m => m.rating).filter(Boolean);
    song.status = statuses.length ? statuses.reduce((a, b) => STATUSES.indexOf(b) > STATUSES.indexOf(a) ? b : a) : null;
    song.rating = ratings.length ? Math.max(...ratings) : null;
  }
  return data;
}

const lyricsText = (lines) => (lines || []).map(l => l.text.replace(/\s+$/, "")).join("\n").replace(/\s+$/, "");

function isChordLine(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every(w => /^([A-G][#b]?[^\/\s]*(\/[A-G][#b]?)?|N\.?C\.?|\||%|x\d+|\(|\))$/.test(w));
}

function linesFrom(text, old) {  // lines that keep their words keep their times (like the PC does)
  let at = 0;
  return text.split("\n").map(t => {
    const chord = isChordLine(t);
    let start = null;
    for (let j = at; j < old.length; j++) {
      if (old[j].text.replace(/\s+$/, "") === t.replace(/\s+$/, "") && !!old[j].chord === chord) { start = old[j].start; at = j + 1; break; }
    }
    return { text: t, chord, start };
  });
}

function forgetReceived() {
  const received = new Set(state.base?.received || []);
  const before = state.changes.length;
  state.changes = state.changes.filter(c => !received.has(c.id));
  if (state.changes.length !== before) {
    const kept = new Set(state.changes.map(c => c.file).filter(Boolean));
    saveChanges();
    storedKeys().then(keys => keys.filter(k => String(k).startsWith("added:") && !kept.has(k.slice(6)))
                                  .forEach(k => unstore(k).catch(() => {})));
  }
}

// --- Keeping changes --------------------------------------------------------------------------------------

const saveChanges = () => stored("changes", state.changes);

async function unstore(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function record(change) {
  const c = { id: uid(), at: new Date().toISOString(), save: state.base.save, ...change };
  if (c.type === "song" || c.type === "memo" || c.type === "lyrics" || c.type === "tick" || c.type === "ember") {
    // the same thing changed again before sending: one change, from the first value to the newest
    const same = state.changes.find(o => !o.sent && o.type === c.type && o.song === c.song && o.memo === c.memo &&
                                         o.field === c.field && o.item === c.item);
    if (same) {
      same.to = c.to;
      same.at = c.at;
      if (JSON.stringify(same.from) === JSON.stringify(same.to)) state.changes.splice(state.changes.indexOf(same), 1);
    } else {
      state.changes.push(c);
    }
  } else {
    state.changes.push(c);
  }
  await saveChanges();
  refreshData();
}

function updatePending() {
  const box = document.getElementById("pending");
  const unsent = state.changes.filter(c => !c.sent).length, waiting = state.changes.filter(c => c.sent).length;
  box.hidden = !state.base || (!unsent && !waiting);
  if (box.hidden) return;
  box.innerHTML = unsent
    ? `<span>${unsent} change${unsent === 1 ? "" : "s"} not sent</span><button id="send" class="primary">Send changes</button>`
    : `<span>${waiting} change${waiting === 1 ? "" : "s"} sent, waiting for Hearthsong to open them</span><button id="send">Send again</button>`;
  document.getElementById("send").addEventListener("click", () => sendChanges(!unsent).catch(e => notice(e.message)));
}

// --- Song page edits ---------------------------------------------------------------------------------------

function addForm(section) {
  if (section === "steps") return `<form class="addform" data-add="steps"><input name="text" placeholder="A new step" required><button>Add</button></form>`;
  if (section === "journal") return `<form class="addform col" data-add="journal"><textarea name="text" rows="3" placeholder="A journal entry" required></textarea><button>Add to the journal</button></form>`;
  if (section === "fragments") return `
    <form class="addform col" data-add="fragments">
      <select name="kind">${["chords", "melody", "riff", "thought"].map(k => `<option value="${k}">${KINDS[k]}</option>`).join("")}</select>
      <textarea name="text" rows="3" placeholder="A fragment" required></textarea><button>Add fragment</button>
    </form>
    <label class="addfile">+ Audio<input type="file" data-addfile="audio" accept="audio/*,.m4a,.mp3,.wav,.aac,.caf" hidden></label>`;
  return `
    <label class="addfile">+ Picture<input type="file" data-addfile="picture" accept="image/*" multiple hidden></label>
    <form class="addform" data-add="inspiration"><input name="text" placeholder="A quote or words" required><button>Add</button></form>`;
}

function hookSongEdits(song) {
  const edit = document.getElementById("edit");
  if (edit) edit.addEventListener("click", () => { state.editing = "song:" + song.id; render(); });
  view.querySelectorAll("[data-tick]").forEach(b => b.addEventListener("click", async () => {
    const step = song.next_steps.find(s => s.id === Number(b.dataset.tick));
    const pending = state.changes.find(c => !c.sent && c.type === "tick" && c.song === song.id && c.item === step.id);
    await record({ type: "tick", song: song.id, item: step.id, from: pending ? pending.from : step.done, to: !step.done });
    state.keepScroll = true;
    render();
  }));
  // a step added here and not sent yet: its tick goes with it ("done" in the add)
  view.querySelectorAll("[data-ticknew]").forEach(b => b.addEventListener("click", async () => {
    const c = state.changes.find(o => o.id === b.dataset.ticknew && !o.sent);
    if (c) { c.done = !c.done; await saveChanges(); refreshData(); }
    state.keepScroll = true;
    render();
  }));
  const form = document.getElementById("songform");
  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const field of SONG_FIELDS) {
        const now = (values[field] ?? "").replace(/\r/g, "");
        const shown = String(song[field] ?? "");
        if (now.trim() === shown.trim() || (field === "title" && !now.trim())) continue;
        const pending = state.changes.find(c => !c.sent && c.type === "song" && c.song === song.id && c.field === field);
        const from = pending ? pending.from : shown;  // what this phone showed: sent changes included
        await record({ type: "song", song: song.id, field, from, to: field === "title" ? now.trim() : now });
      }
      state.editing = null;
      render();
    });
    document.getElementById("canceledit").addEventListener("click", () => { state.editing = null; render(); });
  }
  view.querySelectorAll("[data-remove]").forEach(b => b.addEventListener("click", async () => {
    const c = state.changes.find(o => o.id === b.dataset.remove && !o.sent);
    if (!c) return;
    state.changes.splice(state.changes.indexOf(c), 1);
    await saveChanges();
    if (c.file) await unstore("added:" + c.file).catch(() => {});
    refreshData();
    state.keepScroll = true;
    render();
  }));
  view.querySelectorAll("form[data-add]").forEach(f => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(f));
    const text = (values.text || "").trim();
    if (!text) return;
    const section = f.dataset.add;
    const kind = section === "fragments" ? values.kind : section === "inspiration" ? "text" : null;
    await record({ type: "add", song: song.id, section, kind, text });
    state.keepScroll = true;
    render();
  }));
  view.querySelectorAll("[data-addfile]").forEach(input => input.addEventListener("change", async () => {
    const files = [...input.files];
    input.value = "";
    try {
      for (const file of files) await (input.dataset.addfile === "picture" ? addPicture(song, file) : addAudio(song, file));
    } catch (e) {
      notice(e.message);
    }
    state.keepScroll = true;
    render();
  }));
}

async function addPicture(song, file) {
  const blob = await shrink(file);
  const name = `picture-${uid().slice(0, 10)}.jpg`;
  await stored("added:" + name, blob);
  await record({ type: "add", song: song.id, section: "inspiration", kind: "image", file: name });
}

function shrink(file, longest = 2000) {  // at most 2000 px on the long side, as JPEG (iPhone HEIC photos too)
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error("That picture couldn't be read.")), "image/jpeg", 0.88);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`${file.name} couldn't be read as a picture.`)); };
    img.src = url;
  });
}

async function addAudio(song, file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!AUDIO_TYPES.includes(ext)) throw new Error(`${file.name}: pick an audio file (.m4a, .mp3, .wav or .aac).`);
  const stem = file.name.replace(/\.[^.]+$/, "");
  const label = (prompt("A name for this voice clip:", stem) ?? stem).trim() || stem;
  const name = `clip-${uid().slice(0, 10)}.${ext}`;
  await stored("added:" + name, file);  // as it is: never changed
  await record({ type: "add", song: song.id, section: "fragments", kind: "voice", file: name, label });
}

// --- Memo edits: status, stars, lyrics -------------------------------------------------------------------------

function memoEditor(memo) {
  const chips = [null, ...STATUSES].map(s => `<button class="chip${memo.status === s ? " on" : ""}" data-status="${s ?? ""}">${s ? dot(s) + STATUS_WORDS[s] : "None"}</button>`).join("");
  const starButtons = [1, 2, 3, 4, 5].map(n => `<button class="star${memo.rating >= n ? " on" : ""}" data-stars="${n}" aria-label="${n} stars">★</button>`).join("");
  return `<div class="memoedit">
    <div class="small">Status</div><div class="chips wrap">${chips}</div>
    <div class="small">Stars <button class="link" data-stars="0">none</button></div><div class="starrow">${starButtons}</div>
  </div>`;
}

function hookMemoEdits(memo) {
  const edit = document.getElementById("edit");
  if (edit) edit.addEventListener("click", () => {
    state.editing = state.editing === "memo:" + memo.code ? null : "memo:" + memo.code;
    state.keepScroll = true;
    render();
  });
  const change = async (field, to) => {
    const pending = state.changes.find(c => !c.sent && c.type === "memo" && c.memo === memo.code && c.field === field);
    await record({ type: "memo", memo: memo.code, field, from: pending ? pending.from : (memo[field] ?? null), to });
    state.keepScroll = true;
    render();
  };
  view.querySelectorAll("[data-status]").forEach(b => b.closest(".memoedit") && b.addEventListener("click", () => change("status", b.dataset.status || null)));
  view.querySelectorAll("[data-stars]").forEach(b => b.addEventListener("click", () => change("rating", Number(b.dataset.stars) || null)));
  const lyrics = document.getElementById("editlyrics");
  if (lyrics) lyrics.addEventListener("click", () => { state.editing = "lyrics:" + memo.code; render(); });
}

function lyricsEditor(memo) {
  view.innerHTML = `
    <article class="page">
      <h1>${esc(memo.title)}</h1>
      <p class="small">Chord lines go over their words, as on the PC. Lines that keep their words keep their timing;
        new lines light up once Hearthsong times them again.</p>
      <textarea class="lyricsbox" id="lyricsbox" spellcheck="false" autocapitalize="off" autocorrect="off">${esc(lyricsText(memo.lyrics?.lines))}</textarea>
      <div class="formbuttons"><button class="primary" id="savelyrics">Save</button><button id="cancellyrics">Cancel</button></div>
    </article>`;
  document.getElementById("cancellyrics").addEventListener("click", () => { state.editing = "memo:" + memo.code; render(); });
  document.getElementById("savelyrics").addEventListener("click", async () => {
    const text = document.getElementById("lyricsbox").value.replace(/\r/g, "").replace(/\s+$/, "");
    if (text !== lyricsText(memo.lyrics?.lines)) {
      const pending = state.changes.find(c => !c.sent && c.type === "lyrics" && c.memo === memo.code);
      await record({ type: "lyrics", memo: memo.code, from: pending ? pending.from : lyricsText(memo.lyrics?.lines), to: text });
    }
    state.editing = null;
    render();
  });
  scroller.scrollTo(0, 0);
}

// --- Send changes -------------------------------------------------------------------------------------------------

async function sendChanges(again = false) {
  const sending = state.changes.filter(c => again ? c.sent : !c.sent);
  if (!sending.length) return;
  const stamp = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `Hearthsong changes ${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}.${pad(stamp.getMinutes())}.zip`;
  const files = [];
  for (const c of sending) {
    if (!c.file) continue;
    const blob = await stored("added:" + c.file);
    if (blob) files.push({ name: c.file, blob });
  }
  const changes = sending.map(({ sent, ...c }) => c);
  const info = { app: "Hearthsong", kind: "changes", format: 1, id: uid(), from_save: state.base.save,
                 made: stamp.toISOString(), changes };
  files.unshift({ name: "changes.json", blob: new Blob([JSON.stringify(info)], { type: "application/json" }) });
  const zip = await Zip.make(files);
  if (zip.size > 100e6 && !confirm(`This is ${Math.round(zip.size / 1e6)} MB (big pictures or audio). Send it anyway?`)) return;
  const file = new File([zip], name, { type: "application/zip" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
    } catch (e) {
      if (e.name === "AbortError") return;  // closed without saving: still not sent
      throw e;
    }
  } else {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  for (const c of sending) c.sent = info.id;
  await saveChanges();
  notice("Save it in iCloud Drive → Hearthsong → Changes. Hearthsong takes it in the next time it opens.");
  render();
}

// --- Space on this phone ----------------------------------------------------------------------------------------

async function fillStorage() {
  const box = document.getElementById("storage");
  if (!box || !navigator.storage?.estimate) return;
  const { usage } = await navigator.storage.estimate();
  box.innerHTML = `On this phone: ${Math.round(usage / 1e6)} MB${copyZips.size
    ? ` · <button class="link" id="dropcopies">Remove listening copies</button>` : ""}`;
  document.getElementById("dropcopies")?.addEventListener("click", async () => {
    if (!confirm("Remove the listening copies from this phone? Memos can't play until you open Hearthsong songs.zip again.")) return;
    audio.pause();
    for (const key of [...copyZips.keys()]) await dropCopies(key);
    render();
  });
}
