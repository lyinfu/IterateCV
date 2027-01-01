// The dividers between the sidebar, the editor and the preview: dragged, or moved
// with the arrow keys, each panel's size remembered.
import { $, el } from "/ui.js";
import { state } from "/state.js";

// Each size is the panel's own, kept in a CSS variable and remembered; double-clicking its divider resets it.
// A panel grows away from its fixed edge, the one its divider is not on.
const PANELS = {
  sidebar: { axis: "x", fixedEdge: "left", variable: "--sidebar-width", storageKey: "iteratecv.sidebarWidth",
             element: () => $("aside"), min: 180, max: () => 480 },
  editorWidth: { axis: "x", fixedEdge: "left", variable: "--editor-width", storageKey: "iteratecv.editorWidth",
                 element: () => $("#work .editor"), min: 320, max: () => $("#work").clientWidth - 360 },
  editorHeight: { axis: "y", fixedEdge: "top", variable: "--editor-height", storageKey: "iteratecv.editorHeight",
                  element: () => $("#work .editor"), min: 120, max: () => $("#work").clientHeight - 160 },
  notesHeight: { axis: "y", fixedEdge: "bottom", variable: "--notes-height", storageKey: "iteratecv.notesHeight",
                 element: () => $("#notes"), min: 48, max: () => $("#work").clientHeight - 120 },
  notesWidth: { axis: "x", fixedEdge: "right", variable: "--notes-width", storageKey: "iteratecv.notesWidth",
                element: () => $("#notes"), min: 160, max: () => $("#work").clientWidth - 320 },
};
// The panel each divider of the work area resizes, by where the preview is.
const WORK_DIVIDER_PANELS = {
  right: { editor: "editorWidth", notes: "notesHeight" },
  bottom: { editor: "editorHeight", notes: "notesWidth" },
};
const DIVIDER_KEY_STEP = 16;
const DIVIDER_KEY_DIRECTIONS = { x: { ArrowLeft: -1, ArrowRight: 1 }, y: { ArrowUp: -1, ArrowDown: 1 } };
const GROWS_TOWARDS_POINTER = { left: true, top: true, right: false, bottom: false };

function panelOf(slot) {
  return PANELS[WORK_DIVIDER_PANELS[state.previewAt][slot] ?? slot];
}

function panelSize(panel) {
  const box = panel.element().getBoundingClientRect();
  return panel.axis === "x" ? box.width : box.height;
}

function setPanelSize(slot, size) {
  const panel = panelOf(slot);
  if (size === null) {
    document.documentElement.style.removeProperty(panel.variable);
    localStorage.removeItem(panel.storageKey);
  } else {
    const clamped = Math.round(Math.max(panel.min, Math.min(size, panel.max())));
    document.documentElement.style.setProperty(panel.variable, `${clamped}px`);
    localStorage.setItem(panel.storageKey, String(clamped));
  }
  describeDivider(slot);
}

/** The panel's size with its divider dragged to the pointer. */
function sizeAtPointer(panel, box, pointer) {
  const { axis, fixedEdge } = panel;
  const position = axis === "x" ? pointer.clientX : pointer.clientY;
  return GROWS_TOWARDS_POINTER[fixedEdge] ? position - box[fixedEdge] : box[fixedEdge] - position;
}

const dividers = new Map();

/** Gives a divider its orientation, range and current size, so assistive technology can announce them. */
export function describeDivider(slot) {
  const node = dividers.get(slot);
  const panel = panelOf(slot);
  if (!node?.isConnected || !panel.element()) return;
  node.classList.toggle("divider--x", panel.axis === "x");
  node.classList.toggle("divider--y", panel.axis === "y");
  node.setAttribute("aria-orientation", panel.axis === "x" ? "vertical" : "horizontal");
  const size = Math.round(panelSize(panel));
  node.setAttribute("aria-valuemin", String(panel.min));
  node.setAttribute("aria-valuemax", String(Math.max(panel.min, Math.round(panel.max()))));
  node.setAttribute("aria-valuenow", String(size));
  node.setAttribute("aria-valuetext", `${size} pixels`);
}

export function describeDividers() {
  for (const slot of dividers.keys()) describeDivider(slot);
}

export function divider(slot, label, node = el("div")) {
  dividers.set(slot, node);
  Object.assign(node, { className: `divider divider--${slot} divider--${panelOf(slot).axis}`, tabIndex: 0, title: "Drag to resize; double-click to reset" });
  node.setAttribute("role", "separator");
  node.setAttribute("aria-label", label);
  node.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    e.preventDefault();
    node.setPointerCapture(e.pointerId);
    const panel = panelOf(slot);
    const box = panel.element().getBoundingClientRect();
    const drag = new AbortController();
    const end = () => {
      drag.abort();
      node.classList.remove("dragging");
      delete document.body.dataset.resizing;
    };
    node.classList.add("dragging");
    document.body.dataset.resizing = panel.axis;
    node.addEventListener("pointermove", move => setPanelSize(slot, sizeAtPointer(panel, box, move)), { signal: drag.signal });
    node.addEventListener("pointerup", end, { signal: drag.signal });
    node.addEventListener("pointercancel", end, { signal: drag.signal });
  });
  node.addEventListener("dblclick", () => setPanelSize(slot, null));
  node.addEventListener("keydown", e => {
    const panel = panelOf(slot);
    const direction = DIVIDER_KEY_DIRECTIONS[panel.axis][e.key];
    if (!direction) return;
    e.preventDefault();
    const growth = GROWS_TOWARDS_POINTER[panel.fixedEdge] ? direction : -direction;
    setPanelSize(slot, panelSize(panel) + growth * DIVIDER_KEY_STEP);
  });
  return node;
}

// Restored as saved; CSS keeps them within the window until the next drag clamps them again.
for (const panel of Object.values(PANELS)) {
  const saved = Number(localStorage.getItem(panel.storageKey));
  if (saved) document.documentElement.style.setProperty(panel.variable, `${saved}px`);
}
$("#work").dataset.previewAt = state.previewAt;
divider("sidebar", "Resize the sidebar", $("#sidebar-divider"));
describeDivider("sidebar");
window.addEventListener("resize", describeDividers);
