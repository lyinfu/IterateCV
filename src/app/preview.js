// The preview: its bar, the frame it renders the open or pinned file in, in one sheet
// or printed pages, zoom and scroll, and locating a block in it. It reaches the rest
// of the app through the functions given to connectPreview.
import { $, el, api, banner } from "/ui.js";
import { linkedId, sameRecord } from "/records.js";
import { state } from "/state.js";
import { connectPageAdjust, keepPageCount, notePageCount, refreshAdjustControl, renderPagesMenu, renderPagesStatus } from "/page-adjust.js";

let app;

export function connectPreview(ctx) {
  app = ctx;
  connectPageAdjust({
    editorText: ctx.editorText, setEditorText: ctx.setEditorText, isReadOnly: ctx.isReadOnly, showSplitMenu: ctx.showSplitMenu,
    previewTarget, measurePages,
  });
}

export function renderPreviewbar() {
  const target = previewTarget();
  const bar = el("div", { className: "viewbar", id: "previewbar" });
  const modes = el("div", { role: "group", ariaLabel: "Preview mode" });
  for (const [mode, label, title] of [["sheet", "Sheet", "One long sheet"], ["pages", "Pages", "Split into pages as printed"]]) {
    const b = el("button", { textContent: label, title, onclick: () => setPreviewMode(mode) });
    b.dataset.mode = mode;
    b.setAttribute("aria-pressed", String(mode === state.previewMode));
    const menu = mode === "pages" && renderPagesMenu();
    modes.append(menu ? el("span", { className: "split-button" }, b, menu) : b);
  }
  const layoutStatus = el("span", { id: "layout-status", className: "gap", role: "status", textContent: "Laying out…", hidden: !state.pagedLayout });
  bar.append(modes, layoutStatus, renderPagesStatus(), renderPinControl());
  if (target.collection === "blocks") {
    const variantsToggle = el("button", {
      id: "variants-toggle", className: "gap", textContent: "All variants",
      title: "Show the block's base and every variant, the open one marked; press again for this block only",
      onclick: () => setBlockScope(state.blockScope === "variants" ? "block" : "variants"),
    });
    variantsToggle.setAttribute("aria-pressed", String(state.blockScope === "variants"));
    bar.append(variantsToggle);
  }
  const saved = target.collection === "pages" ? "page" : "block";
  const openInTab = el("button", {
    id: "open-in-tab", textContent: "Open in tab",
    onclick: () => window.open(previewedRenderUrl({ pages: state.previewMode === "pages" }), "_blank"),
  });
  openInTab.dataset.saved = saved;
  describeOpenInTab(openInTab);
  bar.append(el("div", { className: "push", role: "group", ariaLabel: "Open or print" },
    openInTab,
    el("button", {
      textContent: "Print pages…", title: `Print the saved ${saved} as laid out in the Pages view; to get a PDF, choose Save as PDF`,
      onclick: printPages,
    }),
  ));
  return bar;
}

/** Open in tab opens the saved record in the preview's current mode, Sheet or Pages. */
function describeOpenInTab(button) {
  const saved = button.dataset.saved;
  button.title = state.previewMode === "pages"
    ? `Open the saved ${saved} on its own, split into pages as printed`
    : `Open the saved ${saved} on its own; printed from there, the browser decides where pages break`;
}

/** How the preview is shown: its zoom and where it sits; below it, or beside the main bar when the preview is at the bottom. */
export function renderZoombar() {
  const zoom = el("div", { role: "group", ariaLabel: "Zoom" },
    el("button", { textContent: "Fit", title: "Zoom so the page's width fits the preview", onclick: fitZoom }),
    el("button", { textContent: "−", title: "Zoom out", onclick: () => stepZoom(-1) }),
    el("button", { id: "zoom-level", title: "Reset to 100%", onclick: () => setZoom(1) }),
    el("button", { textContent: "+", title: "Zoom in", onclick: () => stepZoom(1) }),
  );
  const previewAtToggle = el("button", {
    id: "preview-at-toggle", className: "gap",
    onclick: () => setPreviewAt(state.previewAt === "right" ? "bottom" : "right"),
  });
  describePreviewAtToggle(previewAtToggle);
  return el("div", { className: "viewbar", id: "zoombar" }, zoom, previewAtToggle);
}

/** Pin, for no pin; with one, a choice between the open file and the pinned one, and a button to unpin. */
export function renderPinControl() {
  const pinned = state.pinned;
  if (!pinned) {
    return el("button", {
      id: "pin", className: "gap", textContent: "Pin", title: "Keep the preview on this file while you open others",
      onclick: () => setPinned({ collection: state.open.collection, id: state.open.id }),
    });
  }
  const choice = (showingPinned, props) => {
    const button = el("button", { onclick: () => setShowingPinned(showingPinned), ...props });
    button.setAttribute("aria-pressed", String(state.showingPinned === showingPinned));
    return button;
  };
  return el("div", { id: "pin", className: "gap", role: "group", ariaLabel: "Preview the open file or the pinned one" },
    choice(false, { textContent: "Current file", title: "Preview the current file; the pin stays" }),
    choice(true, {
      id: "pin-target", textContent: `Pinned: ${app.listedItem(pinned)?.title || pinned.id}`,
      title: "Preview the pinned file, which follows changes to what it uses",
    }),
    el("button", { textContent: "×", title: "Unpin", ariaLabel: "Unpin", onclick: () => setPinned(null) }));
}

/** Pins a file and shows it, or with null removes the pin. */
export function setPinned(pinned) {
  state.pinned = pinned;
  state.showingPinned = !!pinned;
  refreshPreviewTarget();
}

export function setShowingPinned(showingPinned) {
  if (state.showingPinned === showingPinned) return;
  state.showingPinned = showingPinned;
  refreshPreviewTarget();
}

function refreshPreviewTarget() {
  $("#previewbar")?.replaceWith(renderPreviewbar());
  applyZoom();
  preview();
}

/** What the preview shows: the pinned file while it is shown, or else the open one. */
function previewTarget() {
  return state.pinned && state.showingPinned ? state.pinned : state.open;
}


/**
 * A saved record as a standalone document: a page, or a block alone or with its variants;
 * laid out as printed pages, and then printed, when asked.
 */
export function renderUrl({ collection, id }, { variants = false, pages = false, print = false } = {}) {
  const path = collection === "pages" ? `/render/${encodeURIComponent(id)}` : `/render/block/${encodeURIComponent(id)}`;
  const query = [collection === "blocks" && variants && "variants", pages && "pages", print && "print"].filter(Boolean);
  return query.length ? `${path}?${query.join("&")}` : path;
}

/** The previewed record as a standalone document, as the preview shows it. */
function previewedRenderUrl(options = {}) {
  return renderUrl(previewTarget(), { variants: state.blockScope === "variants", ...options });
}

function printPages() {
  const unsavedShown = state.dirty && previewDependsOn(state.open.collection, state.open.id, draftBase());
  if (unsavedShown && !confirm("Printing uses the saved files, without your unsaved changes. Continue?")) return;
  window.open(previewedRenderUrl({ pages: true, print: true }), "_blank");
}

const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function stepZoom(direction) {
  const index = ZOOM_LEVELS.findIndex(level => level >= state.previewZoom);
  const next = ZOOM_LEVELS[(index < 0 ? ZOOM_LEVELS.length - 1 : index) + direction];
  if (next) setZoom(next);
}

function setZoom(level) {
  state.previewZoom = level;
  applyZoom();
}

// Room kept beside the paper, in the preview's own pixels, so its edges and shadow stay in sight.
const FIT_MARGIN = 32;

/** Asks the shown preview how wide its paper is; the answer sets the zoom (see zoomToPaper). */
function fitZoom() {
  const frame = shownPreviewFrame();
  if (!isPreviewReady(frame)) return;
  state.fitPending = true;
  frame.contentWindow.postMessage({ measurePaper: true }, "*");
}

function zoomToPaper({ width, scrollbar }) {
  state.fitPending = false;
  const room = $("#preview-frame")?.clientWidth;
  if (!room || !(width > 0)) return setZoom(1);
  const fitted = Math.floor(room / (width + FIT_MARGIN + (scrollbar || 0)) * 100) / 100;
  setZoom(Math.max(ZOOM_LEVELS[0], Math.min(fitted, ZOOM_LEVELS.at(-1))));
}

export function applyZoom() {
  $("#preview-frame")?.style.setProperty("--zoom", state.previewZoom);
  const label = $("#zoom-level");
  if (label) label.textContent = `${Math.round(state.previewZoom * 100)}%`;
  sendEndRoom();
}

/** Beside the editor, the zoom bar lies over the frame's corner: the frame leaves room for it, in its own (zoomed) pixels. */
function sendEndRoom(frame = shownPreviewFrame()) {
  const bar = $("#zoombar");
  if (!frame?.contentWindow || !bar) return;
  const room = state.previewAt === "right" ? Math.ceil(bar.offsetHeight / state.previewZoom) : 0;
  frame.contentWindow.postMessage({ endRoom: room }, "*");
}

function previewScrollKey() {
  const target = previewTarget();
  const scope = target.collection === "blocks" ? `:${state.blockScope}` : "";
  return `${state.previewMode}${scope}:${target.collection}/${target.id}`;
}

function rememberScroll(position, key = state.open && previewScrollKey()) {
  if (key) state.previewScroll.set(key, position);
}

function rememberedScroll() {
  return state.previewScroll.get(previewScrollKey()) ?? { x: 0, y: 0 };
}

/** Double-clicking a block in the preview opens the stored block it shows. */
function openFromPreview(marker) {
  if (typeof marker?.id === "string") app.openRecord("blocks", marker.id);
}

/**
 * The Write button on a block in the preview: in a page's preview, the page's
 * Write view on that entry (overriding it for this page only); in a block's,
 * that block's Write view. Opens the previewed file first when it is not the
 * open one, such as a pinned page.
 */
async function writeFromPreview(marker) {
  const shown = previewTarget();
  const entry = shown.collection === "pages" && typeof marker?.entry === "string" ? marker.entry.split(":").map(Number) : null;
  const target = entry ? shown : typeof marker?.id === "string" ? { collection: "blocks", id: marker.id } : null;
  if (!target) return;
  if (!sameRecord(target, state.open) && !await app.openRecord(target.collection, target.id)) return;
  if (entry) state.entrySelections.set(target.id, { si: entry[0], bi: entry[1] });
  app.showView("write");
}

// ---------- locating a block in the preview

/** Whether the shown frame can locate blocks now: it said it is ready (see /preview-frame.js), with no newer layout under way. */
function isPreviewReady(frame) {
  return !!frame && "ready" in frame.dataset && !state.pagedLayout;
}

/**
 * Scrolls the preview to `marker`'s block and flashes it (see /preview-overlay.js):
 * at once when the preview is ready, else once it is. With `afterRender`, waits
 * for the render under way, as after switching what the preview shows.
 * Resolves to whether the block is in the preview, or null when a later Locate replaced this one.
 */
function locateInPreview(marker, { afterRender = false } = {}) {
  state.pendingLocate?.resolve(null);
  return new Promise(resolve => {
    state.pendingLocate = { marker, resolve };
    if (!afterRender) runPendingLocate();
  });
}

function runPendingLocate() {
  const pending = state.pendingLocate;
  const frame = shownPreviewFrame();
  if (!pending || !isPreviewReady(frame)) return;
  state.pendingLocate = null;
  state.locateReply?.resolve(null);
  state.locateReply = { request: ++state.locateRequests, resolve: pending.resolve };
  frame.contentWindow.postMessage({ locate: pending.marker, request: state.locateReply.request }, "*");
}

/**
 * From a Write view: shows its bullets' block in the preview, `marker` being
 * {entry} for a page's entry or {id} for a block. The preview is searched as it
 * is; when it shows the pinned file and the block is not there, the banner
 * offers to show the current file instead, keeping the pin.
 */
export async function locateFromWriter(marker) {
  const shown = previewTarget();
  const inPinned = !sameRecord(shown, state.open);
  const pinnedName = `“${app.listedItem(shown)?.title || shown.id}”`;
  const showCurrent = ["Show current file", async () => {
    banner("");
    setShowingPinned(false);
    reportLocated(await locateInPreview(marker, { afterRender: true }), "This block is not in the preview.");
  }];
  // A page's entries are told apart by their place in that page, which means nothing in another file.
  if (marker.entry !== undefined && inPinned) {
    reportLocated(false, `The preview shows the pinned file ${pinnedName}, not this page.`, [showCurrent]);
    return;
  }
  const found = await locateInPreview(marker);
  if (inPinned) reportLocated(found, `The pinned file ${pinnedName} does not show this block.`, [showCurrent]);
  else reportLocated(found, "This block is not in the preview.");
}

/** Says so when the block was not found; once it is, takes down what an earlier Locate said, and nothing else. */
function reportLocated(found, message, actions = []) {
  if (found === null) return;
  if (!found) {
    state.locateMessage = message;
    banner(message, { actions });
  } else if ($("#banner span")?.textContent === state.locateMessage) {
    banner("");
  }
}

/** Renders the previewed record, with the open file's unsaved text in place of its saved file. */
export async function preview() {
  const o = state.open;
  if (!o) return;
  const target = previewTarget();
  // An unreadable file has no text to preview until it is edited.
  const draftReadable = !o.record.error || state.dirty;
  if (!draftReadable && sameRecord(target, o)) return;
  const seq = ++state.previewSeq;
  // Until this render answers, nothing is known about what the preview depends on.
  state.previewDeps = null;
  const body = draftReadable ? { draft: { collection: o.collection, id: o.id, yaml: app.editorText() } } : {};
  if (target.collection === "pages") body.page = target.id; else body.block = target.id;
  if (target.collection === "blocks" && state.blockScope === "variants") {
    body.variants = true;
    if (o.collection === "blocks") body.focus = o.id;
  }
  let result;
  try {
    result = await api("/api/preview", { method: "POST", body });
  } catch (e) {
    if (seq !== state.previewSeq) return;
    state.previewVariants = null;
    state.previewDeps = null;
    app.renderNotes([e.message], []);
    runPendingLocate();
    return;
  }
  if (seq !== state.previewSeq) return;
  state.previewVariants = result.variants ?? null;
  state.previewDeps = result.deps ?? null;
  // Reloading the frame for the same page would only make it blink.
  if (result.html !== state.lastPreviewHtml) {
    state.lastPreviewHtml = result.html;
    showPreview(result.html);
  } else {
    keepPageCount();
    runPendingLocate();
  }
  app.renderNotes([], result.warnings);
}

export function previewDraft() {
  const o = state.open;
  if (o && previewDependsOn(o.collection, o.id, draftBase())) preview();
}

/** The block the open block's unsaved text uses, read from its `use:` line. */
function draftBase() {
  if (state.open?.collection !== "blocks") return "";
  const use = app.editorText().match(/^use:[ \t]*(.*?)[ \t]*$/m)?.[1] ?? "";
  return linkedId(use.replace(/^(["'])(.*)\1$/, "$2"));
}

/**
 * Whether a change to a record can change the preview: it was read to render
 * the preview, or it is a block whose `use` (`base`) joins the family shown.
 * Every family member is a dependency, the archived ones left out of view too.
 */
export function previewDependsOn(collection, id, base) {
  const deps = state.previewDeps;
  if (!deps || !id) return true;
  if (deps.includes(`${collection}/${id}`) || deps.includes(`${collection}/*`)) return true;
  return collection === "blocks" && !!base && !!state.previewVariants && deps.includes(`blocks/${base}`);
}

function setPreviewMode(mode) {
  state.previewMode = mode;
  localStorage.setItem("iteratecv.previewMode", mode);
  for (const b of document.querySelectorAll("#previewbar [data-mode]")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  }
  const openInTab = $("#open-in-tab");
  if (openInTab) describeOpenInTab(openInTab);
  cancelPagedLayout();
  refreshAdjustControl();
  if (state.lastPreviewHtml) showPreview(state.lastPreviewHtml);
}

function setPreviewAt(place) {
  state.previewAt = place;
  localStorage.setItem("iteratecv.previewAt", place);
  $("#work").dataset.previewAt = place;
  app.setNotesFolded(false);
  describePreviewAtToggle($("#preview-at-toggle"));
  app.describeDividers();
  sendEndRoom();
}

/** The toggle shows where pressing it moves the preview. */
function describePreviewAtToggle(button) {
  const toBottom = state.previewAt === "right";
  button.textContent = toBottom ? "Wide" : "Beside";
  button.title = toBottom ? "Move the preview below the editor" : "Move the preview beside the editor";
}

function setBlockScope(scope) {
  state.blockScope = scope;
  localStorage.setItem("iteratecv.blockScope", scope);
  $("#variants-toggle").setAttribute("aria-pressed", String(scope === "variants"));
  preview();
}

// Never with allow-same-origin: scripts with same-origin access would let a record's HTML out of the sandbox.
// Both modes run /preview-frame.js inside the frame, which talks to the app by messages; Pages also runs Paged.js.
const PREVIEW_SANDBOX = "allow-scripts";

// Paged.js lays the page out as printed sheets; /paged-preview.js prepares it, as the server's pagedHead does.
const pagedHead = nonce => `<script nonce="${nonce}" src="/paged-preview.js"><\/script><script nonce="${nonce}" src="/vendor/paged.polyfill.js"><\/script>`;

// As the server's policy for /render: only the app's own scripts run in the frame, by nonce, so a record's
// HTML cannot read the page and send it out.
const framePolicy = nonce => `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'; `
  + `connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'">`;

const newNonce = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));

/**
 * What the preview's frame gets in its head: the key it reports its scroll
 * position with, so a late message can't land on another record or mode, and
 * /preview-frame.js with the overlay it mounts. Sheet mode scrolls back to the
 * remembered place itself; Pages mode is told to, once laid out. A frame
 * that only measures its pages has no place to remember, and no key.
 */
function frameScripts(mode, nonce, { measuring = false } = {}) {
  const settings = measuring ? { key: null }
    : mode === "sheet" ? { key: previewScrollKey(), restore: rememberedScroll() } : { key: previewScrollKey() };
  const scripts = `<script nonce="${nonce}">window.previewScroll = ${JSON.stringify(settings).replace(/</g, "\\u003c")};<\/script>`
    + `<script nonce="${nonce}" src="/preview-overlay.js"><\/script><script nonce="${nonce}" src="/preview-frame.js"><\/script>`;
  return mode === "sheet" ? `${scripts}<script nonce="${nonce}">previewFrame.readyWhenLoaded();<\/script>` : scripts + pagedHead(nonce);
}

/** The page for the frame: its policy first in the head, before anything of the page, and the app's scripts last. */
function withFrameHead(html, mode, options) {
  const nonce = newNonce();
  const headStart = /<head\b[^>]*>/i.exec(html);
  const policyAt = headStart ? headStart.index + headStart[0].length : 0;
  const headEnd = html.search(/<\/head>/i);
  const scriptsAt = headEnd < 0 ? policyAt : headEnd;
  return html.slice(0, policyAt) + framePolicy(nonce) + html.slice(policyAt, scriptsAt) + frameScripts(mode, nonce, options) + html.slice(scriptsAt);
}

export function createPreviewFrame() {
  return el("iframe", { title: "Preview", sandbox: PREVIEW_SANDBOX });
}

/** A preview frame, not yet placed, that lays `html` out as printed; `measuring` when it is only measured (see measurePages). */
function pagesFrame(html, { measuring = false } = {}) {
  const frame = createPreviewFrame();
  frame.srcdoc = withFrameHead(html, "pages", { measuring });
  return frame;
}

// How long one layout may take before measuring gives up on it.
const MEASURE_TIMEOUT = 15000;

/**
 * Lays `html` out as printed in a frame of its own, out of sight in `host`
 * (under the preview shown, by default), and resolves to its {measureLayout}
 * answer for `properties`, with `fonts` (see /preview-frame.js); rejects when
 * it is not laid out in time. The frame stays on screen, as browsers pause
 * frames that are hidden: `host` keeps it from view.
 */
export function measurePages(html, { properties = {}, fonts = false, host = $("#preview-frame") } = {}) {
  if (!host) return Promise.reject(new Error("the preview is closed"));
  const frame = pagesFrame(html, { measuring: true });
  frame.classList.add("laying-out", "measuring");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("the page was not laid out in time"));
    }, MEASURE_TIMEOUT);
    const onMessage = e => {
      if (e.source !== frame.contentWindow) return;
      if (e.data?.ready) frame.contentWindow.postMessage({ measureLayout: { properties, fonts } }, "*");
      if (e.data?.layout) {
        finish();
        resolve(e.data.layout);
      }
    };
    window.addEventListener("message", onMessage);
    host.append(frame);
  });
}

function shownPreviewFrame() {
  return $("#preview-frame iframe:not(.laying-out)");
}

function showPreview(html) {
  if (state.previewMode === "pages") {
    if (state.pagedLayout) state.queuedPagesHtml = html;
    else layOutPages(html);
    return;
  }
  cancelPagedLayout();
  const iframe = shownPreviewFrame();
  if (!iframe) return;
  delete iframe.dataset.blank;
  delete iframe.dataset.ready;
  iframe.srcdoc = withFrameHead(html, "sheet");
}

/**
 * Lays the pages out in a frame of their own, under the version shown, which
 * it replaces once laid out and scrolled to the remembered place; with nothing
 * shown yet and nothing to scroll back to, the pages appear as they are laid out.
 */
function layOutPages(html) {
  const shown = shownPreviewFrame();
  if (!shown) return;
  const { x, y } = rememberedScroll();
  const inPlace = "blank" in shown.dataset && x === 0 && y === 0;
  const frame = pagesFrame(html);
  if (inPlace) {
    shown.replaceWith(frame);
  } else {
    frame.classList.add("laying-out");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    shown.after(frame);
  }
  notePageCount(null, null);
  setPagedLayout({ frame, inPlace, target: previewTarget() });
}

function onPagesLaidOut(layout) {
  if (layout.inPlace) finishPagedLayout();
  else layout.frame.contentWindow.postMessage({ scrollTo: rememberedScroll() }, "*");
}

function revealLaidOutPages(layout) {
  // Frames measuring pages (see measurePages) finish on their own.
  for (const old of $("#preview-frame").querySelectorAll("iframe:not(.measuring)")) {
    if (old !== layout.frame) old.remove();
  }
  layout.frame.classList.remove("laying-out");
  layout.frame.removeAttribute("aria-hidden");
  layout.frame.removeAttribute("tabindex");
  layout.frame.contentWindow.postMessage({ shown: true }, "*");
  finishPagedLayout();
}

function finishPagedLayout() {
  if (state.pagedLayout) state.pagedLayout.frame.dataset.ready = "";
  setPagedLayout(null);
  const queued = state.queuedPagesHtml;
  state.queuedPagesHtml = null;
  if (queued !== null) showPreview(queued);
  runPendingLocate();
}

function cancelPagedLayout() {
  if (state.pagedLayout && !state.pagedLayout.inPlace) state.pagedLayout.frame.remove();
  state.queuedPagesHtml = null;
  setPagedLayout(null);
}

function setPagedLayout(layout) {
  state.pagedLayout = layout;
  const status = $("#layout-status");
  if (status) status.hidden = !layout;
}

window.addEventListener("message", e => {
  const layout = state.pagedLayout;
  if (layout && e.source === layout.frame.contentWindow) {
    if (e.data?.ready) {
      notePageCount(layout.target, e.data.pages);
      sendEndRoom(layout.frame);
      onPagesLaidOut(layout);
    }
    if (e.data?.scrolled && !layout.inPlace) revealLaidOutPages(layout);
  }
  const iframe = shownPreviewFrame();
  if (!iframe || e.source !== iframe.contentWindow) return;
  // A Pages frame is ready once its layout is finished, above.
  if (e.data?.ready && !layout) {
    iframe.dataset.ready = "";
    sendEndRoom(iframe);
    runPendingLocate();
  }
  if (e.data?.open) openFromPreview(e.data.open);
  if (e.data?.write) writeFromPreview(e.data.write);
  if (state.fitPending && e.data?.paper) zoomToPaper(e.data.paper);
  if (typeof e.data?.located === "boolean" && state.locateReply?.request === e.data.request) {
    state.locateReply.resolve(e.data.located);
    state.locateReply = null;
  }
  const position = e.data?.previewScroll;
  if (Number.isFinite(position?.x) && Number.isFinite(position?.y) && typeof position.key === "string") {
    rememberScroll({ x: position.x, y: position.y }, position.key);
    if (e.data.byUser) hideZoombarWhileScrolling();
  }
});

// How long the zoom bar stays hidden after the reader's last scroll.
const ZOOMBAR_SCROLL_PAUSE = 600;
let zoombarTimer = null;

function hideZoombarWhileScrolling() {
  const bar = $("#zoombar");
  if (!bar) return;
  bar.dataset.scrolling = "";
  clearTimeout(zoombarTimer);
  zoombarTimer = setTimeout(() => delete bar.dataset.scrolling, ZOOMBAR_SCROLL_PAUSE);
}
