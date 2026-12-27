// Embers: sentences that have no song yet, as on the desktop (loose_lines.py). Written, changed, removed and added to a
// song here; each is a change like the others (edits.js), sent to the PC with "Send changes".
// A phone file from before 2026-12-27 has no embers, and that Hearthsong wouldn't know what to do with one: no writing then.
"use strict";

const DRAFT = "hearthsong-ember-draft";  // what's in the box and not added yet: still there after the app was closed
state.ember = null;      // the ember that's open for changing
state.emberSearch = "";

function pageTabs(open) {
  const n = state.data.embers?.length || 0;
  const tab = (key, href, words) => `<a class="pagetab" href="${href}" ${key === open ? 'aria-current="page"' : ""}>${words}</a>`;
  return `<nav class="pagetabs" aria-label="Pages">${tab("library", "#", "Library")}${tab("embers", "#/embers", `Embers${n ? ` <span class="count">${n}</span>` : ""}`)}</nav>`;
}

// The PC gives an ember written here its own number once it has it, and remembers the id it had here: changes made in
// between still find it
const findEmber = (embers, item) => embers.find(e => e.id === item || (e.phone && item === "new-" + e.phone));

function overlayEmber(data, songs, c) {
  if (!data.embers) return;
  if (c.type === "ember-add") {
    if (!findEmber(data.embers, "new-" + c.id)) data.embers.unshift({ id: "new-" + c.id, text: c.text, made: c.at, unsent: !c.sent });
    return;
  }
  const ember = findEmber(data.embers, c.item), song = songs.get(c.song);
  if (!ember) return;
  if (c.type === "ember") ember.text = c.to;
  else if (c.type === "ember-remove") data.embers.splice(data.embers.indexOf(ember), 1);
  else if (c.type === "ember-song" && song) {
    data.embers.splice(data.embers.indexOf(ember), 1);
    song.fragments.push({ id: "new-" + c.id, kind: "thought", text: ember.text, label: null, file: null, made: c.at, unsent: !c.sent });
  }
}

async function removeEmber(ember) {
  const added = isNew(ember) && state.changes.find(c => c.type === "ember-add" && "new-" + c.id === ember.id && !c.sent);
  // changes to it that weren't sent have nothing to say any more; one the PC never heard of just goes
  state.changes = state.changes.filter(c => c !== added && !(c.type === "ember" && c.item === ember.id && !c.sent));
  if (added) { await saveChanges(); refreshData(); }
  else await record({ type: "ember-remove", item: ember.id, text: ember.text });
}

function embersPage() {
  const embers = state.data.embers;
  if (!embers) {
    view.innerHTML = `${pageTabs("embers")}<p class="empty">Close the newest Hearthsong on your PC once, then tap Open and pick Hearthsong phone.zip again. Embers work after that.</p>`;
    return;
  }
  view.innerHTML = `
    ${pageTabs("embers")}
    <div class="searchline" id="searchline" ${state.emberSearch ? "" : "hidden"}>
      <input type="search" id="search" placeholder="Search embers" value="${esc(state.emberSearch)}" autocomplete="off" aria-label="Search embers"></div>
    <form class="addform col" id="emberform">
      <textarea name="text" rows="2" placeholder="Write a line…" aria-label="A new ember">${esc(localStorage.getItem(DRAFT) || "")}</textarea>
      <button class="primary">Add ember</button>
    </form>
    <div id="results"></div>`;
  setActions(`<button id="find" aria-label="Search" aria-controls="searchline">${icon("search")}</button>`);
  const form = document.getElementById("emberform"), box = form.elements.text;
  box.addEventListener("input", () => localStorage.setItem(DRAFT, box.value));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = box.value.replace(/\r/g, "").trim();
    if (!text) return;
    box.value = "";  // at once, so a second tap doesn't add it twice
    await record({ type: "ember-add", text });
    localStorage.removeItem(DRAFT);
    state.emberSearch = "";  // (it would be hidden if it doesn't match)
    render();
  });
  const search = document.getElementById("search"), line = document.getElementById("searchline"), find = document.getElementById("find");
  search.addEventListener("input", () => { state.emberSearch = search.value; emberRows(); });
  find.setAttribute("aria-expanded", String(!line.hidden));
  find.addEventListener("click", () => {
    line.hidden = !line.hidden;
    find.setAttribute("aria-expanded", String(!line.hidden));
    if (!line.hidden) return search.focus();
    state.emberSearch = search.value = "";
    emberRows();
  });
  emberRows();
  if (!state.keepScroll) scroller.scrollTo(0, 0);
  state.keepScroll = false;
}

function emberRows() {
  const words = state.emberSearch.toLowerCase().split(/\s+/).filter(Boolean);
  const all = state.data.embers;
  const shown = all.filter(e => e.id === state.ember || words.every(w => e.text.toLowerCase().includes(w)));
  const songs = [...state.data.songs].sort((a, b) => a.title.localeCompare(b.title));
  const results = document.getElementById("results");
  results.innerHTML = shown.map(e => e.id === state.ember ? `
    <form class="ember addform col" data-change="${esc(e.id)}">
      <textarea name="text" rows="3" aria-label="The ember">${esc(e.text)}</textarea>
      <div class="formbuttons"><button class="primary">Save</button><button type="button" data-cancel>Cancel</button></div>
      ${songs.length ? `<select data-tosong aria-label="Add to a song"><option value="">Add to a song…</option>${songs.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join("")}</select>` : ""}
      <button type="button" class="link" data-removeember>Remove</button>
    </form>` : `
    <button class="ember" data-ember="${esc(e.id)}"><span class="text">${esc(e.text)}</span><span class="label">${when(e.made, false)}${isNew(e) ? newTag : ""}</span></button>`).join("")
    || `<p class="empty">${all.length ? "No ember matches." : "No embers yet. Write a line that has no song."}</p>`;
  results.querySelectorAll("[data-ember]").forEach(b => b.addEventListener("click", () => {
    state.ember = all.find(e => String(e.id) === b.dataset.ember).id;
    emberRows();
  }));
  const form = results.querySelector("[data-change]");
  if (!form) return;
  const ember = all.find(e => e.id === state.ember), box = form.elements.text;
  const done = () => { state.ember = null; state.keepScroll = true; render(); };
  const save = async () => {  // an emptied ember isn't saved: Remove is what takes one away
    const text = box.value.replace(/\r/g, "").trim();
    if (!text || text === ember.text.trim()) return;
    const added = state.changes.find(c => c.type === "ember-add" && "new-" + c.id === ember.id && !c.sent);
    if (added) { added.text = text; await saveChanges(); refreshData(); return; }
    const pending = state.changes.find(c => !c.sent && c.type === "ember" && c.item === ember.id);
    await record({ type: "ember", item: ember.id, from: pending ? pending.from : ember.text, to: text });
  };
  form.addEventListener("submit", async (e) => { e.preventDefault(); await save(); done(); });
  form.querySelector("[data-cancel]").addEventListener("click", done);
  form.querySelector("[data-tosong]")?.addEventListener("change", async (e) => {
    const song = state.data.songs.find(s => String(s.id) === e.target.value);
    if (!song) return;
    await save();  // with the words as they are in the box
    await record({ type: "ember-song", item: ember.id, song: song.id, text: box.value.trim() || ember.text });
    done();
    notice(`It's in ${song.title}'s Fragments now.`);
  });
  form.querySelector("[data-removeember]").addEventListener("click", async () => {
    if (!confirm("Remove this ember? On the PC it waits in the recycle bin for 21 days.")) return;
    await removeEmber(ember);
    done();
  });
}
