// The Retire and Trash tools: archiving what nothing uses any more, and restoring or
// purging deleted files. It reaches the rest of the app through the functions given
// to connectCleanup.
import { $, el, api, banner } from "/ui.js";
import { state } from "/state.js";
import { loadLists, setFilter, typeName } from "/sidebar.js";

let app;

export function connectCleanup(ctx) {
  app = ctx;
}

/** Shows archived files only, in the sidebar, newest archived first. */
function browseArchive() {
  setFilter("is:archived");
  $("#filter").focus();
}

export async function showRetire() {
  const { candidates } = await api("/api/retire");
  const chosen = new Set();
  const archiveChosen = el("button", { className: "primary", textContent: "Archive chosen…", disabled: true,
    onclick: () => archiveCandidates([...chosen]) });
  const boxes = [];
  const all = el("input", { type: "checkbox", ariaLabel: "Choose all", onchange: () => {
    for (const box of boxes) box.checked = all.checked;
    candidates.forEach(c => choose(c.id, all.checked));
  } });
  // "Choose all" is ticked when every block is chosen, and partly ticked when some are.
  const showChosen = () => {
    archiveChosen.disabled = !chosen.size;
    archiveChosen.textContent = chosen.size ? `Archive ${chosen.size} chosen…` : "Archive chosen…";
    all.checked = chosen.size > 0 && chosen.size === candidates.length;
    all.indeterminate = chosen.size > 0 && chosen.size < candidates.length;
  };
  app.showToolbar("Retire", el("button", { textContent: "Browse the archive", title: "Show only archived files in the sidebar", onclick: browseArchive }), archiveChosen);
  const choose = (id, on) => { if (on) chosen.add(id); else chosen.delete(id); showChosen(); };
  const userLinks = users => users.length
    ? users.flatMap((user, i) => [i ? ", " : "", app.fileLink(user.title, user, { title: `${user.collection}/${user.id}` }),
        user.archived ? el("small", { className: "archived-mark", textContent: " · archived" }) : ""])
    : ["nothing"];
  const row = candidate => {
    const box = el("input", { type: "checkbox", ariaLabel: `Choose ${candidate.title}`, onchange: () => choose(candidate.id, box.checked) });
    boxes.push(box);
    return el("tr", {},
      el("td", {}, box),
      el("td", {}, app.fileLink(candidate.title, { collection: "blocks", id: candidate.id }), el("br"), el("small", { textContent: `blocks/${candidate.id}.icv.md` })),
      el("td", { textContent: typeName(candidate.type) }),
      el("td", {}, ...userLinks(candidate.users)));
  };
  const byType = [...candidates].sort((a, b) => typeName(a.type).localeCompare(typeName(b.type)) || a.title.localeCompare(b.title));
  $("#work").replaceChildren(el("div", { id: "retire", className: "tool-page" },
    el("p", { textContent: "Active blocks that nothing active uses: no active page uses them, and their variants are archived or listed here too. Archived, they keep rendering wherever archived files use them." }),
    candidates.length
      ? el("table", {},
          el("thead", {}, el("tr", {}, el("th", {}, all), el("th", { textContent: "Block" }), el("th", { textContent: "Type" }), el("th", { textContent: "Used by" }))),
          el("tbody", {}, ...byType.map(row)))
      : el("p", { textContent: "Every active block is in use." })));
}

async function archiveCandidates(ids) {
  try {
    const { outcome, applied } = await app.reviewAndApply("archive-many", { records: ids.map(id => ({ collection: "blocks", id })) }, { applyLabel: "Archive" });
    if (outcome !== "applied") return;
    state.archivedSinceLoad = true;
    await loadLists();
    await showRetire();
    banner(`Archived ${applied.length} block(s).`, { actions: [["Browse the archive", browseArchive]] });
  } catch (e) {
    banner(e.message, { error: true, actions: e.status === 409 ? [["Try again", () => archiveCandidates(ids)]] : [] });
  }
}

// ---------- trash

export async function showTrash() {
  const { enabled, items } = await api("/api/trash");
  const empty = el("button", { textContent: "Empty trash", disabled: !items.length, onclick: () => purgeTrash("all", `Delete all ${items.length} file(s) in the trash for good?`) });
  app.showToolbar("Trash", empty);
  const row = item => el("tr", {},
    el("td", {}, el("strong", { textContent: item.title }), el("br"), el("small", { textContent: `${item.collection}/${item.id}.icv.md` })),
    el("td", { textContent: new Date(item.deleted).toLocaleString(), title: item.deleted }),
    el("td", { className: "trash-actions" },
      el("button", { textContent: "Restore", title: "Move it back, under its own id", onclick: () => restoreTrashed(item) }),
      el("button", { textContent: "Delete for good", onclick: () => purgeTrash([item.key], `Delete “${item.title}” for good?`) })));
  $("#work").replaceChildren(el("div", { id: "trash", className: "tool-page" },
    enabled ? "" : el("p", { className: "trash-off", textContent: "The trash is off (general.trash in config.yaml), so files deleted now are deleted for good. Files trashed before are listed below." }),
    items.length
      ? el("table", {}, el("thead", {}, el("tr", {}, el("th", { textContent: "File" }), el("th", { textContent: "Deleted" }), el("th"))), el("tbody", {}, ...items.map(row)))
      : el("p", { textContent: "The trash is empty." })));
}

async function restoreTrashed(item) {
  try {
    const record = await api("/api/trash", { method: "POST", body: { restore: item.key } });
    await loadLists();
    await showTrash();
    banner(`Restored “${item.title}”.`, { actions: [["Open it", () => app.openRecord(record.collection, record.id)]] });
  } catch (e) {
    banner(e.message, { error: true });
  }
}

async function purgeTrash(purge, question) {
  if (!confirm(question)) return;
  try {
    await api("/api/trash", { method: "POST", body: { purge } });
    await showTrash();
    banner(purge === "all" ? "Emptied the trash." : "Deleted for good.");
  } catch (e) {
    banner(e.message, { error: true });
  }
}
