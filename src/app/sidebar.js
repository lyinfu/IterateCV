// The sidebar: the lists of pages and blocks, the filter over them, the files visited,
// and each file's context menu. It reaches the rest of the app through the functions
// given to connectSidebar.
import { $, el, api, banner } from "/ui.js";
import { link, linkedId, sameRecord } from "/records.js";
import { state } from "/state.js";
import { actionRegistry } from "/actions.js";
import { bindShortcuts, keysLabel } from "/shortcuts.js";
import { renderPinControl, renderUrl, setPinned, setShowingPinned } from "/preview.js";

let app;

export function connectSidebar(ctx) {
  app = ctx;
}


export async function loadLists() {
  const [definitions, pages, blocks, recordFilter] = await Promise.all([
    api("/api/definitions"), api("/api/data/pages"), api("/api/data/blocks"), import("/record-filter.js"),
  ]);
  state.definitions = definitions;
  state.pages = pages.map(p => ({ ...p, collection: "pages" }));
  state.blocks = blocks.map(b => ({ ...b, collection: "blocks" }));
  if (!state.recordFilter) {
    state.recordFilter = recordFilter;
    state.compiledFilter = recordFilter.compileFilter(state.filter);
  }
  renderLists();
  // The pinned file may have been retitled.
  $("#pin")?.replaceWith(renderPinControl());
}

// A page or a block dragged from the sidebar, as "collection/id".
export const DRAG_RECORD = "application/x-iteratecv-record";

function itemButton(collection, item, label, extraClass = "") {
  const active = state.open && state.open.collection === collection && state.open.id === item.id;
  // Safari does not focus a clicked button, and the arrow keys move on from the focused item.
  const b = el("button", { className: `${active ? "active" : ""} ${extraClass}`, title: item.id,
    onclick: () => { b.focus(); app.openRecord(collection, item.id); } });
  Object.assign(b.dataset, { collection, id: item.id });
  if (active) b.setAttribute("aria-current", "true");
  // Drag into Compare; a block also into a page in the builder, and dropped on the text view, it inserts the link.
  b.draggable = true;
  b.addEventListener("dragstart", e => {
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData(DRAG_RECORD, `${collection}/${item.id}`);
    if (collection !== "blocks") return;
    e.dataTransfer.setData("application/x-iteratecv-block", item.id);
    e.dataTransfer.setData("text/plain", `"${link(item.id)}"`);
  });
  if (item.error) b.append(el("span", { className: "bad", textContent: "⚠ " }));
  b.append(label);
  if (app.replacingBlock() && app.replacementProblem(app.replacingBlock().id, { ...item, collection })) {
    b.classList.add("ineligible");
    b.title = `${item.id}: ${app.replacementProblem(app.replacingBlock().id, { ...item, collection })}`;
  }
  if (item.archived) {
    b.classList.add("archived");
    b.append(el("span", { className: "archived-mark", textContent: " · archived" }));
  }
  return el("li", {}, b);
}

/** Whether the sidebar leaves archived files out: by default, unless the filter asks for them with is:archived. */
function hidingArchived() {
  return state.hideArchived && !state.compiledFilter?.mentions("is", "archived");
}

function matchesFilter(item) {
  if (item.archived && hidingArchived()) return false;
  return !state.compiledFilter || state.compiledFilter.test(item, state.filterIndex);
}

function renderArchivedChip() {
  const chip = $("#archived-chip");
  const count = [...state.pages, ...state.blocks].filter(r => r.archived).length;
  const asked = !!state.compiledFilter?.mentions("is", "archived");
  chip.hidden = !count || asked || (state.hideArchived && !state.archivedSinceLoad);
  chip.setAttribute("aria-pressed", String(state.hideArchived));
  chip.textContent = state.hideArchived ? `Archived hidden (${count}) ×` : "Hide archived";
  chip.title = state.hideArchived ? "Show archived files in the lists too" : "Leave archived files out of the lists again";
}

$("#archived-chip").onclick = () => {
  state.hideArchived = !state.hideArchived;
  renderLists();
  if ($("#archived-chip").hidden) $("#filter").focus();
};

/** Items as listed, blocks and their variants alike: by file name, or newest archived first while the filter asks for is:archived. */
function inListOrder(items) {
  if (!state.compiledFilter?.mentions("is", "archived")) return items;
  return [...items].sort((a, b) => (b.archived ?? "").localeCompare(a.archived ?? ""));
}

export function typeName(id) {
  return state.definitions.types.find(t => t.id === id)?.name || id;
}

/** A definition's name as lists show it: the app's own marked (built-in). */
export function listedName(definition) {
  return definition.builtIn ? `${definition.name} (built-in)` : definition.name;
}

/** Definitions to choose from: the database's own first, then the app's, each in the order given. */
export function ownFirst(definitions) {
  return [...definitions.filter(d => !d.builtIn), ...definitions.filter(d => d.builtIn)];
}

/** The page type a page's `type` names, or undefined. */
export function pageTypeOf(type) {
  return state.definitions.pageTypes.find(t => t.id === type);
}

function pageTypeName(type) {
  return pageTypeOf(type)?.name || type;
}

function sidebarItems() {
  return [...document.querySelectorAll("aside li button")];
}

export function renderLists() {
  const focused = document.activeElement?.closest?.("aside li button")?.dataset;
  const focusedKey = focused && `${focused.collection}/${focused.id}`;
  state.filterIndex = state.recordFilter?.indexRecords({
    pages: state.pages, blocks: state.blocks, typeNameOf: item => item.collection === "pages" ? pageTypeName(item.type) : typeName(item.type),
  });
  // Pages grouped by their `type`.
  const pageGroups = new Map();
  for (const p of inListOrder(state.pages.filter(matchesFilter))) {
    const key = pageTypeOf(p.type)?.id ?? (p.type || "(no type)");
    if (!pageGroups.has(key)) pageGroups.set(key, []);
    pageGroups.get(key).push(p);
  }
  // Each type is a group of its own, so its sticky heading leaves when the group ends.
  $("#pages").replaceChildren(...[...pageGroups].sort().map(([type, items]) => el("div", {},
    el("h3", { textContent: pageTypeName(type) }),
    el("ul", {}, ...items.map(p => itemButton("pages", p, p.title || p.id))))));
  // Blocks grouped by type; variants listed under the block they use.
  const byType = new Map();
  for (const b of state.blocks) {
    const key = b.type || "(no type)";
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key).push(b);
  }
  const container = $("#blocks");
  container.replaceChildren();
  for (const [type, items] of [...byType].sort((a, b) => typeName(a[0]).localeCompare(typeName(b[0])))) {
    const ids = new Set(items.map(i => i.id));
    const baseOf = i => linkedId(i.use);
    const roots = inListOrder(items.filter(i => !i.use || !ids.has(baseOf(i))));
    const variantsOf = item => inListOrder(items.filter(i => i.use && baseOf(i) === item.id));
    // A block that does not match stays, muted, when a variant of it does, so the variant keeps its place.
    const shown = item => matchesFilter(item) || variantsOf(item).some(shown);
    const list = el("ul");
    const add = (item, depth) => {
      if (!shown(item)) return;
      const classes = [depth ? "variant" : "", matchesFilter(item) ? "" : "context"].join(" ");
      list.append(itemButton("blocks", item, item.title || item.id, classes));
      for (const variant of variantsOf(item)) add(variant, depth + 1);
    };
    roots.forEach(r => add(r, 0));
    if (list.children.length) container.append(el("div", {}, el("h3", { textContent: typeName(type) }), list));
  }
  for (const section of [$("#pages"), container]) {
    if (!section.children.length && !state.compiledFilter?.empty) section.append(el("p", { className: "no-match", textContent: "No matches" }));
  }
  renderArchivedChip();
  const problems = state.compiledFilter?.problems ?? [];
  $("#filter-problems").textContent = problems.join(" ");
  $("#filter-problems").hidden = !problems.length;
  const refocused = focusedKey && sidebarItems().find(b => `${b.dataset.collection}/${b.dataset.id}` === focusedKey);
  refocused?.focus();
  renderVisitButtons();
  measureSidebarHeads();
}

// ---------- sidebar keys and visits

export function setFilter(text) {
  state.filter = text;
  state.compiledFilter = state.recordFilter?.compileFilter(text) ?? null;
  $("#filter").value = text;
  $("#clear-filter").hidden = !text;
  renderLists();
}

// The filter's help, opened by its ?: a click on a term adds it to the filter.
function fillFilterHelp(help) {
  const { OPERATORS, IS_VALUES, FILTER_EXAMPLES } = state.recordFilter;
  const term = (text, what) => el("li", {}, el("button", {
    type: "button", title: `Add ${text} to the filter`,
    onclick: () => {
      setFilter(`${state.filter.trim()} ${text}`.trimStart());
      showFilterHelp(false);
      $("#filter").focus();
    },
  }, el("code", { textContent: text }), el("span", { textContent: what })));
  help.append(
    el("p", { textContent: "Words match the title or file name. Also:" }),
    el("ul", {}, ...Object.entries(OPERATORS).map(([name, what]) => term(`${name}:`, what))),
    el("p", { textContent: `is: takes ${Object.entries(IS_VALUES).map(([value, what]) => `${value} (${what})`).join(", ")}.` }),
    el("p", { textContent: "Examples:" }),
    el("ul", {}, ...FILTER_EXAMPLES.map(([text, what]) => term(text, what))),
  );
}

function showFilterHelp(show) {
  const help = $("#filter-help");
  if (show && !help.childElementCount) fillFilterHelp(help);
  help.hidden = !show;
  $("#filter-help-btn").setAttribute("aria-expanded", String(show));
}

const filterHelpOpen = () => !$("#filter-help").hidden;

$("#filter").addEventListener("input", e => setFilter(e.target.value));
$("#filter").addEventListener("keydown", e => {
  if (e.key === "Enter") sidebarItems()[0]?.click();
});
$("#filter-help-btn").onclick = () => showFilterHelp(!filterHelpOpen());
$(".filter-box").addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (filterHelpOpen()) {
    if (e.target.closest("#filter-help")) $("#filter-help-btn").focus();
    showFilterHelp(false);
  } else if (e.target === $("#filter") && state.filter) {
    setFilter("");
  }
});
document.addEventListener("mousedown", e => {
  if (filterHelpOpen() && !e.target.closest(".filter-box")) showFilterHelp(false);
});
$("#clear-filter").onclick = () => { setFilter(""); $("#filter").focus(); };

function sidebarItemOf({ collection, id }) {
  return sidebarItems().find(b => b.dataset.collection === collection && b.dataset.id === id);
}

function focusSidebarItem(file) {
  sidebarItemOf(file)?.focus();
}

// A filter that hides the file is cleared, and archived files shown, so it can be shown.
export function locateInSidebar(file) {
  if (!sidebarItemOf(file)) setFilter("");
  if (!sidebarItemOf(file) && state.hideArchived) {
    state.hideArchived = false;
    renderLists();
  }
  const item = sidebarItemOf(file);
  if (!item) return;
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: "center" });
  // Reading the layout between removing and adding the class restarts a flash already running.
  item.classList.remove("located");
  void item.offsetWidth;
  item.classList.add("located");
  item.addEventListener("animationend", () => item.classList.remove("located"), { once: true });
}

/** Opens the first item of the type before (-1) or after (1) the one the given item is in. */
function openNeighbouringType(item, step) {
  const types = [...document.querySelectorAll("aside ul")].filter(list => list.querySelector("li button"));
  types[types.indexOf(item.closest("ul")) + step]?.querySelector("li button").click();
}

// On an item: left and right open the first item of the previous or next type.
$("aside").addEventListener("keydown", e => {
  if (e.altKey || e.ctrlKey || e.metaKey || !sidebarItems().includes(e.target)) return;
  if (["ArrowLeft", "ArrowRight"].includes(e.key) && !e.shiftKey) {
    e.preventDefault();
    openNeighbouringType(e.target, e.key === "ArrowRight" ? 1 : -1);
  }
});

/** Goes back (-1) or forward (1) through the files visited; the focus follows, so the keys go on from the item opened. */
function visitFromSidebar(step) {
  goVisit(step).then(opened => opened && focusSidebarItem(state.open));
}

// What the keys do on a sidebar item (see /shortcuts.js): comma and period go back and forward,
// as typed with any input method. The target is the item, or null elsewhere in the sidebar.
const VISIT_ACTIONS = actionRegistry([
  { id: "back", label: "Back", keys: ",", when: item => !!item, run: () => visitFromSidebar(-1) },
  { id: "forward", label: "Forward", keys: ".", when: item => !!item, run: () => visitFromSidebar(1) },
]);
bindShortcuts($("aside"), VISIT_ACTIONS, e => (sidebarItems().includes(e.target) ? e.target : null));

// Up and down move to the neighbouring item and open it; up from the first item returns to the filter.
$("aside").addEventListener("keydown", e => {
  if (!["ArrowUp", "ArrowDown"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const items = sidebarItems();
  const from = e.target === $("#filter") ? -1 : items.indexOf(e.target);
  if (from === -1 && e.target !== $("#filter")) return;
  const to = from + (e.key === "ArrowDown" ? 1 : -1);
  if (to < -1 || to >= items.length || (from === -1 && to === -1)) return;
  e.preventDefault();
  if (to === -1) $("#filter").focus();
  else items[to].click();
});

// ---------- sidebar context menu

export function copyLink(id) {
  return navigator.clipboard.writeText(link(id)).then(() => banner(`Copied ${link(id)}`));
}

function openInNewTab(target, options) {
  window.open(renderUrl(target, options), "_blank");
}

const isBlock = file => file.collection === "blocks";
const isPinned = file => !!state.pinned && sameRecord(state.pinned, file);

// What the sidebar's menu does to a listed file itself (see /actions.js); the file actions of app.html join them.
const listedFileActions = actionRegistry([
  { id: "open", label: "Open", run: file => sidebarItemOf(file)?.click() },
  { id: "pin", label: "Pin in preview", title: "Keep the preview on this file while you open others",
    when: file => !isPinned(file), unavailable: () => !state.open && "Open a file first: the preview shows beside it", run: file => setPinned(file) },
  { id: "unpin", label: "Unpin from preview", when: file => isPinned(file) && state.showingPinned, run: () => setPinned(null) },
  { id: "showPinned", label: "Show pinned in preview", when: file => isPinned(file) && !state.showingPinned, run: () => setShowingPinned(true) },
  { id: "sheetTab", label: "Sheet view", run: file => openInNewTab(file) },
  { id: "sheetVariantsTab", label: "Sheet view (all variants)", when: isBlock, run: file => openInNewTab(file, { variants: true }) },
  { id: "pagesTab", label: "Pages view", run: file => openInNewTab(file, { pages: true }) },
  { id: "pagesVariantsTab", label: "Pages view (all variants)", when: isBlock, run: file => openInNewTab(file, { pages: true, variants: true }) },
  { id: "compareWith", label: "Compare with…", title: "Open Compare with this file on the left", when: () => !app.compareShown(), run: file => app.compareWith(file) },
  { id: "compareLeft", label: "Set as left", when: () => app.compareShown() && !app.replacingBlock(), run: file => app.setCompareSide("left", file) },
  { id: "compareRight", label: "Set as right", when: () => app.compareShown(), run: file => app.setCompareSide("right", file) },
]);

/** A group of actions under a label, left out when none applies. */
function actionGroup(label, ids, file) {
  const items = listedFileActions.items(ids, file);
  return items.length ? [{ label, items }] : [];
}

function sidebarMenu(item) {
  const file = { collection: item.dataset.collection, id: item.dataset.id };
  return [
    listedFileActions.items(["open", "pin", "unpin", "showPinned"], file),
    actionGroup("Open in new tab", ["sheetTab", "sheetVariantsTab", "pagesTab", "pagesVariantsTab"], file),
    [...actionGroup("Compare", ["compareLeft", "compareRight"], file), ...listedFileActions.items(["compareWith"], file)],
    ...app.sidebarFileActions(file),
  ];
}

async function showSidebarMenu(item, point) {
  const { showContextMenu } = await import("/context-menu.js");
  showContextMenu(sidebarMenu(item), { point, anchor: item });
}

// Right-clicked, the menu opens at the pointer; from the keyboard, under the item.
function menuPoint(item, e) {
  const rect = item.getBoundingClientRect();
  const atPointer = e && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  return atPointer ? { x: e.clientX, y: e.clientY } : { x: rect.left + 6, y: rect.bottom };
}

$("aside").addEventListener("contextmenu", e => {
  const item = e.target.closest("aside li button");
  if (!item) return;
  e.preventDefault();
  item.focus();
  showSidebarMenu(item, menuPoint(item, e));
});

// The context menu key and Shift+F10, which not every browser turns into a contextmenu event.
$("aside").addEventListener("keydown", e => {
  const asked = e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
  if (!asked || !sidebarItems().includes(e.target)) return;
  e.preventDefault();
  showSidebarMenu(e.target, menuPoint(e.target));
});

// The sticky headings stack below one another, and an item scrolled into view, as a focused one is, stops below them all.
function measureSidebarHeads() {
  const aside = $("aside");
  const heights = [".aside-head", "aside h2", "aside h3"].map(selector => $(selector)?.offsetHeight ?? 0);
  aside.style.setProperty("--aside-head-height", `${heights[0]}px`);
  aside.style.setProperty("--section-head-height", `${heights[1]}px`);
  aside.style.scrollPaddingTop = `${heights[0] + heights[1] + heights[2]}px`;
}

new ResizeObserver(measureSidebarHeads).observe($(".aside-head"));

const MAX_VISITS = 100;

export function recordVisit(collection, id) {
  const current = state.visits[state.visitAt];
  if (current?.collection === collection && current.id === id) return;
  state.visits.splice(state.visitAt + 1, Infinity, { collection, id });
  if (state.visits.length > MAX_VISITS) state.visits.shift();
  state.visitAt = state.visits.length - 1;
}

export function listedItem({ collection, id }) {
  return (collection === "pages" ? state.pages : state.blocks).find(i => i.id === id);
}

/** The place in the history one step back (-1) or forward (1), skipping files deleted since; -1 if there is none. */
function visitTarget(step) {
  // With nothing open (a tool, or after a delete), back returns to the file that was open.
  let at = state.open || step > 0 ? state.visitAt + step : state.visitAt;
  for (; at >= 0 && at < state.visits.length; at += step) {
    if (listedItem(state.visits[at])) return at;
  }
  return -1;
}

function renderVisitButtons() {
  for (const [button, step, id] of [[$("#back"), -1, "back"], [$("#forward"), 1, "forward"]]) {
    const at = visitTarget(step);
    const item = at >= 0 && listedItem(state.visits[at]);
    const [{ label }] = VISIT_ACTIONS.items([id], true);
    button.disabled = !item;
    button.title = item ? `${label} to ${item.title || item.id} (${keysLabel(VISIT_ACTIONS.keysOf(id))})` : label;
  }
}

/** Opens the file one step back or forward in the visits; true once it is shown. */
async function goVisit(step) {
  const at = visitTarget(step);
  if (at < 0) return false;
  const { collection, id } = state.visits[at];
  if (!await app.openRecord(collection, id, { remember: false })) return false;
  state.visitAt = at;
  renderVisitButtons();
  return true;
}

$("#back").onclick = () => goVisit(-1);
$("#forward").onclick = () => goVisit(1);
