// Compare: two files side by side, dragged in from the sidebar; and replacing a block,
// which holds the block on the left and offers only what could replace it on the right.
// It reaches the rest of the app through the functions given to connectCompare.
import { $, el, api, banner } from "/ui.js";
import { state } from "/state.js";
import { DRAG_RECORD, listedItem, renderLists, typeName } from "/sidebar.js";

let app;

export function connectCompare(ctx) {
  app = ctx;
}

// While a block is being replaced, Compare holds it on the left and takes only what could replace it on the right.
export let replacing = null;

export function stopReplacing() {
  replacing = null;
}

/** Why the listed file cannot replace the block; null when it can. */
export function replacementProblem(blockId, item) {
  const block = app.listedRecord({ collection: "blocks", id: blockId });
  const wanted = `Pick an active ${typeName(block?.type)} block`;
  if (item?.collection !== "blocks") return `${wanted}: a page cannot replace a block.`;
  if (item.id === blockId) return `${wanted} other than the one being replaced.`;
  if (item.error) return `${wanted}: this one cannot be read.`;
  if (item.archived) return `${wanted}: this one is archived.`;
  if (item.type !== block?.type) return `${wanted}: this one is ${typeName(item.type)}.`;
  if (onlyUsedBy(blockId, item.id)) return `${wanted} that changes something: only this one, or what it is built on, uses it.`;
  return null;
}

/** Whether every active file that uses the block is `replacementId` or a block it is built on, which keep using the block. */
function onlyUsedBy(blockId, replacementId) {
  const chain = new Set();
  for (let id = replacementId; id && !chain.has(id); id = app.listedRecord({ collection: "blocks", id })?.uses[0]) chain.add(id);
  const users = [...state.pages, ...state.blocks].filter(r => !r.archived && r.uses?.includes(blockId));
  return users.length > 0 && users.every(r => r.collection === "blocks" && chain.has(r.id));
}

function replacementCandidates(blockId) {
  return state.blocks
    .filter(b => !replacementProblem(blockId, b))
    .sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id));
}

/** Starts replacing the open block: Compare, with the block on the left and its replacement to choose on the right. */
export async function replaceBlock() {
  const o = state.open;
  if (state.dirty) { banner("Save first: the saved block is replaced.", { error: true }); return; }
  const id = o.id;
  if (!replacementCandidates(id).length) { banner("There is no other active block of this type to replace it with.", { error: true }); return; }
  if (!await app.leaveOpenFile()) return;
  replacing = { id };
  Object.assign(compared, { left: { collection: "blocks", id }, right: null });
  renderLists();
  await showCompare();
}

/** The list of possible replacements, above the right side of Compare, for choosing one without dragging. */
function replacementChooser() {
  const chosen = compared.right?.id ?? "";
  const chooser = el("select", { onchange: () => setCompareSide("right", { collection: "blocks", id: chooser.value }) },
    ...(chosen ? [] : [el("option", { value: "", textContent: "Choose a block…", disabled: true })]),
    ...replacementCandidates(replacing.id).map(b => el("option", { value: b.id, textContent: `${b.title || b.id} — ${b.id}` })));
  chooser.value = chosen;
  withFocusKey(chooser, "replacement");
  return el("label", { className: "compare-chooser" }, "Replace with", chooser);
}

/** Reviews pointing what uses the block at the one on the right; archiving or deleting it is left for afterwards. */
async function reviewReplacement() {
  const { id } = replacing;
  const replacement = compared.right.id;
  try {
    const { outcome, plan } = await app.reviewAndApply("replace-block", { block: id, with: replacement }, { applyLabel: "Replace" });
    if (outcome !== "applied") return;
    await app.openRecord("blocks", id, { force: true, remember: false });
    const block = { collection: "blocks", id };
    banner([`Pointed ${plan.changes.length} file(s) at the new block.`, ...plan.notes.slice(1)].join(" "), {
      actions: [
        ["Archive", () => app.setArchived(block, true)],
        ["Delete…", () => app.remove(block)],
        ["Open the new block", () => app.openRecord("blocks", replacement)],
      ],
    });
  } catch (e) {
    banner(e.message, { error: true, actions: e.status === 409 ? [["Try again", reviewReplacement]] : [] });
  }
}

// ---------- compare

// The two files Compare shows, {collection, id} or null; kept when another file is opened, so Compare returns to them.
export const compared = { left: null, right: null };

export function compareShown() {
  return !!$("#compare");
}

export function compareWith(target) {
  Object.assign(compared, { left: target, right: null });
  app.openTool(app.compareTool);
}

export function setCompareSide(side, target) {
  if (replacing && side === "left") { banner("While replacing, the left side holds the block being replaced.", { error: true }); return; }
  const problem = replacing && target && replacementProblem(replacing.id, listedItem(target) ?? target);
  if (problem) { banner(problem, { error: true }); return; }
  if (replacing) banner("");
  compared[side] = target;
  showCompare();
}

function clearCompared() {
  Object.assign(compared, { left: null, right: null });
  showCompare();
}

function swapCompared() {
  Object.assign(compared, { left: compared.right, right: compared.left });
  showCompare();
}

// Compare is rebuilt whenever its files change, so each of its controls carries a key that
// names it across rebuilds, and the focus returns to the control it was on.
function withFocusKey(control, key) {
  control.dataset.focusKey = key;
  return control;
}

/** The key of the Compare control that has the focus, "compare" for Compare itself; null when the focus is elsewhere. */
function compareFocusKey() {
  const focused = document.activeElement;
  return focused?.closest?.("#toolbar, #compare") ? focused.dataset.focusKey ?? "compare" : null;
}

/** Focuses the Compare control with `key`; true once it has the focus. */
function focusCompareControl(key) {
  const control = [...document.querySelectorAll("#toolbar [data-focus-key], #compare [data-focus-key]")]
    .find(candidate => candidate.dataset.focusKey === key);
  if (!control || control.disabled) return false;
  control.focus();
  return true;
}

function compareSlot(side) {
  const target = compared[side];
  const item = target && listedItem(target);
  const slot = el("div", { className: `compare-slot ${target ? "filled" : ""}` },
    el("span", { className: "compare-slot-side", textContent: side }));
  if (target) {
    slot.append(
      withFocusKey(el("button", { className: "compare-slot-file", title: "Open this file", onclick: () => app.openRecord(target.collection, target.id) },
        el("strong", { textContent: item?.title || target.id }),
        el("small", { textContent: `${target.collection}/${target.id}.icv.md` })), `${side}-open`),
      ...(replacing && side === "left" ? [] : [
        withFocusKey(el("button", { className: "small", textContent: "×", title: `Clear the ${side} side`, ariaLabel: `Clear the ${side} side`,
          onclick: () => setCompareSide(side, null) }), `${side}-clear`)]));
  } else {
    slot.append(el("p", { className: "compare-slot-hint",
      textContent: replacing ? "Drag a block here from the sidebar, or choose one above." : "Drag a page or block here from the sidebar." }));
  }
  const dragsRecord = e => e.dataTransfer.types.includes(DRAG_RECORD);
  slot.addEventListener("dragover", e => {
    if (!dragsRecord(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    slot.classList.add("drop-target");
  });
  slot.addEventListener("dragleave", e => { if (!slot.contains(e.relatedTarget)) slot.classList.remove("drop-target"); });
  slot.addEventListener("drop", e => {
    if (!dragsRecord(e)) return;
    e.preventDefault();
    const [collection, id] = e.dataTransfer.getData(DRAG_RECORD).split("/");
    setCompareSide(side, { collection, id });
  });
  return slot;
}

/** The text a file's text view shows; null, with the side cleared, when it is gone. */
async function comparedText(side) {
  const { collection, id } = compared[side];
  try {
    return (await api(`/api/data/${collection}/${encodeURIComponent(id)}`)).yaml;
  } catch (e) {
    if (e.status !== 404) throw e;
    banner(`${collection}/${id} was deleted, so Compare cleared the ${side} side.`);
    compared[side] = null;
    return null;
  }
}

export async function showCompare() {
  const focusKey = compareFocusKey();
  if (replacing && !compared.left) { stopReplacing(); renderLists(); }
  const empty = !compared.left && !compared.right;
  if (replacing) {
    app.showToolbar(`Replace “${listedItem(compared.left)?.title || replacing.id}” with…`,
      withFocusKey(el("button", { className: "primary", textContent: "Review…", disabled: !compared.right,
        title: compared.right ? "Review pointing what uses this block at the one on the right" : "Choose the block on the right first",
        onclick: reviewReplacement }), "review"),
      withFocusKey(el("button", { textContent: "Cancel", title: "Stop replacing and open the block again",
        onclick: () => app.openRecord("blocks", replacing.id) }), "cancel"));
  } else {
    app.showToolbar("Compare",
      withFocusKey(el("button", { textContent: "Swap sides", title: "Swap the left and right files", disabled: empty, onclick: swapCompared }), "swap"),
      withFocusKey(el("button", { textContent: "Clear", title: "Clear both sides", disabled: empty, onclick: clearCompared }), "clear"));
  }
  const diffArea = el("div", { className: "compare-result" });
  // Compare itself takes the focus when its control is gone, such as Clear once both sides are clear.
  const page = el("div", { id: "compare", className: "tool-page", tabIndex: -1 },
    el("div", { className: "compare-slots" }, ...(replacing ? [replacementChooser()] : []), compareSlot("left"), compareSlot("right")), diffArea);
  $("#work").replaceChildren(page);
  if (focusKey && !focusCompareControl(focusKey)) page.focus();
  if (!compared.left || !compared.right) return;
  const [[left, right], { diffLines }, { chosenLayout, diffCounts, diffView, layoutSwitch }] = await Promise.all([
    Promise.all([comparedText("left"), comparedText("right")]), import("/line-diff.js"), import("/diff-view.js"),
  ]);
  // A newer Compare, or another view, has taken the work area meanwhile.
  if (!diffArea.isConnected) return;
  if (left === null || right === null) { showCompare(); return; }
  if (left === right) {
    diffArea.replaceChildren(el("p", { className: "compare-note", textContent: "The two files have the same text." }));
    return;
  }
  const lines = diffLines(left, right);
  const diff = el("div", { className: "compare-diff" }, diffView(lines, chosenLayout()));
  const showLayout = layout => diff.replaceChildren(diffView(lines, layout));
  const switchButtons = layoutSwitch(showLayout);
  for (const button of switchButtons.children) withFocusKey(button, `layout-${button.dataset.layout}`);
  diffArea.replaceChildren(el("div", { className: "compare-summary" },
    el("p", { className: "compare-note", textContent: `${diffCounts(lines)} lines, from left to right` }), switchButtons), diff);
  // The layout switch was on its way; it takes the focus back unless the focus moved on meanwhile.
  if (focusKey && document.activeElement === page) focusCompareControl(focusKey);
}
