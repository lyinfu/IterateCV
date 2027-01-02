// The Print set tool (alpha): pages to print together, in order, dragged in from the sidebar or added from
// a list, each with the sheets it takes; /print-set prints them (see lib/print-set.js). The set is kept in
// this browser. It reaches the rest of the app through the functions given to connectPrintSetTool.
import { $, el, api } from "/ui.js";
import { state } from "/state.js";
import { DRAG_RECORD, listedItem } from "/sidebar.js";
import { measurePages } from "/preview.js";
import { movedMember, printSetPath, withMember } from "/print-set.js";

const STORAGE_KEY = "iteratecv.printSet";

let app;
let members = [];
// Each member's sheets as laid out when the tool was shown: a number, or an Error.
const sheetCounts = new Map();

/** `ctx`: showToolbar(title, ...actions), fileLink(text, record). */
export function connectPrintSetTool(ctx) {
  app = ctx;
}

function readSet() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(id => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function setMembers(ids) {
  members = ids;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(members));
  render();
  measureSheets();
}

const listedPage = id => listedItem({ collection: "pages", id });

function sheetsText(id) {
  const count = sheetCounts.get(id);
  if (count === undefined) return "Laying out…";
  if (count instanceof Error) return `Could not lay it out: ${count.message}`;
  return `${count} ${count === 1 ? "sheet" : "sheets"}`;
}

const dragsPage = e => e.dataTransfer.types.includes(DRAG_RECORD);

/** Makes `target` take pages dropped on it, put at `at` in the set. */
function takesDrops(target, at) {
  target.addEventListener("dragover", e => {
    if (!dragsPage(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    target.classList.add("drop-target");
  });
  target.addEventListener("dragleave", e => { if (!target.contains(e.relatedTarget)) target.classList.remove("drop-target"); });
  target.addEventListener("drop", e => {
    if (!dragsPage(e)) return;
    e.preventDefault();
    target.classList.remove("drop-target");
    const [collection, id] = e.dataTransfer.getData(DRAG_RECORD).split("/");
    if (collection === "pages") setMembers(withMember(members, id, at));
  });
  return target;
}

function memberRow(id, index) {
  const page = listedPage(id);
  const details = [page?.lang, page?.archived ? "archived" : null, sheetsText(id)].filter(Boolean).join(" · ");
  const button = (text, label, onclick, disabled = false) =>
    el("button", { className: "small", textContent: text, title: label, ariaLabel: label, disabled, onclick });
  return takesDrops(el("li", { className: "compare-slot filled print-set-member" },
    el("span", { className: "compare-slot-side", textContent: String(index + 1) }),
    el("span", { className: "print-set-member-name" },
      app.fileLink(page?.title || id, { collection: "pages", id }),
      el("small", { textContent: details })),
    button("↑", "Move up", () => setMembers(movedMember(members, index, -1)), index === 0),
    button("↓", "Move down", () => setMembers(movedMember(members, index, 1)), index === members.length - 1),
    button("×", "Take it out of the set", () => setMembers(members.filter(other => other !== id)))), index);
}

function addPicker() {
  const offered = state.pages.filter(page => !page.error && !members.includes(page.id));
  const select = el("select", { ariaLabel: "A page to add" },
    el("option", { value: "", textContent: offered.length ? "Add a page…" : "Every page is in the set" }),
    ...offered.map(page => el("option", { value: page.id, textContent: page.archived ? `${page.title || page.id} (archived)` : page.title || page.id })));
  select.disabled = !offered.length;
  select.onchange = () => { if (select.value) setMembers(withMember(members, select.value)); };
  return select;
}

function render() {
  const open = print => window.open(printSetPath(members, { print }), "_blank");
  app.showToolbar("Print set (alpha)",
    el("button", { textContent: "Open in tab", title: "The pages laid out together, as they print", disabled: !members.length, onclick: () => open(false) }),
    el("button", { textContent: "Print…", title: "Print the pages together, as one document", disabled: !members.length, onclick: () => open(true) }));
  const known = members.filter(id => typeof sheetCounts.get(id) === "number");
  const total = known.reduce((sum, id) => sum + sheetCounts.get(id), 0);
  const summary = !members.length ? "No pages yet."
    : `${members.length} ${members.length === 1 ? "page" : "pages"}${known.length === members.length ? ` · ${total} ${total === 1 ? "sheet" : "sheets"}` : ""}`;
  const list = el("ol", { className: "print-set-list" }, ...members.map(memberRow));
  const end = takesDrops(el("div", { className: "compare-slot print-set-drop" },
    el("p", { className: "compare-slot-hint", textContent: "Drag pages here from the sidebar, or add one:" }), addPicker()), members.length);
  // Laid out pages are measured in `host`, which stays as it is, so a page being measured is not reloaded.
  if (!$("#print-set")) {
    $("#work").replaceChildren(el("div", { id: "print-set", className: "tool-page" },
      el("div", { className: "print-set-content" }), el("div", { className: "measuring-host", ariaHidden: "true" })));
  }
  $("#print-set .print-set-content").replaceChildren(
    el("p", { className: "compare-note", textContent: "Alpha: prints pages one after another as one document, each in its own theme and language, until PDF export is ready. Every page prints on the first page's paper size." }),
    el("p", { className: "compare-note" }, el("strong", { textContent: "In Safari: " }),
      "choose your pages' size (such as A4) under Paper Size in the print dialog. Safari keeps a ¼-inch margin of its own, so sheets print at about 94%, as Print pages… does in Safari. For the exact size, print from Chrome or Firefox."),
    el("p", { className: "print-set-summary", role: "status", textContent: summary }),
    list, end);
}

let measuring = false;

// One page at a time, so the layouts do not compete for the computer.
async function measureSheets() {
  if (measuring) return;
  measuring = true;
  try {
    for (let id = members.find(m => !sheetCounts.has(m)); id && $("#print-set"); id = members.find(m => !sheetCounts.has(m))) {
      try {
        const { html } = await api("/api/preview", { method: "POST", body: { page: id } });
        sheetCounts.set(id, (await measurePages(html, { host: $("#print-set .measuring-host") })).pages);
      } catch (e) {
        sheetCounts.set(id, e);
      }
      if ($("#print-set")) render();
    }
  } finally {
    measuring = false;
  }
}

export function showPrintSet() {
  sheetCounts.clear();
  members = readSet().filter(listedPage);
  setMembers(members);
}
