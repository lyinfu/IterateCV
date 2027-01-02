// The ▾ beside Pages, on the preview bar of the open page: how many pages it takes
// as printed, and its own sizes, options.icv.adjust (see /adjust.js): Shrink
// to N pages works them out from the theme's (see /shrink.js), laying the page out
// in hidden frames; Recalculate works them out again, and Reset takes them out.
// The sizes go in the page's unsaved text, as if typed. The bar itself says only
// what needs a look: a page grown past the pages it was shrunk for.
import { $, el, api, banner, markUnavailable } from "/ui.js";
import { actionRegistry } from "/actions.js";
import { sameRecord } from "/records.js";
import { state } from "/state.js";
import { SIZE_PROPERTIES } from "/adjust.js";
import { SHRINK_LAYOUTS, shrinkToPages, startingSizes } from "/shrink.js";

let app;

/**
 * `ctx`: editorText(), setEditorText(text), isReadOnly(), previewTarget(),
 * showSplitMenu(button, sections), and pagesFrame(html), a preview frame not
 * yet placed that lays `html` out as printed.
 */
export function connectPageAdjust(ctx) {
  app = ctx;
}

const pagesLabel = n => `${n} ${n === 1 ? "page" : "pages"}`;

/** The page, as the Fields view reads and writes it (see /form.js); loaded once it is needed. */
let pageText = null;
const loadPageText = async () => (pageText ??= await import("/form.js"));

/** Whether the preview shows the open page, whose text its sizes go in. */
function isAdjustable() {
  const o = state.open;
  return o?.collection === "pages" && sameRecord(app.previewTarget(), o);
}

/** The open page's own sizes, as its unsaved text gives them; null when it has none or they cannot be read yet. */
const draftAdjust = () => pageText?.pageAdjustOf(app.editorText()) ?? null;

/** The number of pages `adjust` aims for, or null. */
function fitPagesOf(adjust) {
  const target = adjust?.fitPages;
  return Number.isInteger(target) && target >= 1 ? target : null;
}

/** Why the page's sizes cannot change now, or "". */
function whyNot() {
  if (app.isReadOnly()) return "The page is archived: read-only until it is unarchived";
  if (state.shrinking) return "The page is being shrunk";
  return "";
}

const adjustActions = actionRegistry([
  {
    id: "shrink",
    label: ({ pages }) => `Shrink to ${pagesLabel(pages)}`,
    title: "Make the gaps, margins, line height and then the text smaller, as little as it takes, starting from the theme's sizes; they go in options.icv.adjust, in place of any the page has",
    unavailable: whyNot,
    run: ({ pages }) => shrinkTo(pages),
  },
  {
    id: "recalculate",
    label: ({ pages }) => `Recalculate for ${pagesLabel(pages)}`,
    title: ({ pages }) => `Work the sizes out again from the theme's, for the page as it is now, to fit ${pagesLabel(pages)}; sizes tuned by hand are replaced`,
    unavailable: whyNot,
    run: ({ pages }) => shrinkTo(pages),
  },
  {
    id: "reset",
    label: "Reset to the theme's sizes",
    title: "Take the page's own sizes (options.icv.adjust) out",
    unavailable: whyNot,
    run: async () => {
      if (await setDraftAdjust(null)) banner("");
    },
  },
]);

/** How many pages the page takes, and how that stands with its own sizes; `over` when it has grown past their fitPages. */
function pagesSummary(pages) {
  const adjust = draftAdjust();
  const target = fitPagesOf(adjust);
  if (target && pages > target) return { text: `${pagesLabel(pages)}, over ${target}`, over: true };
  if (target) return { text: `${pagesLabel(pages)}, shrunk to fit` };
  return { text: adjust ? `${pagesLabel(pages)}, own sizes` : pagesLabel(pages) };
}

/**
 * The menu's sections: the page count over Shrink to each number of pages
 * fewer than now, then Recalculate and Reset when the page has its own sizes.
 */
function menuSections(pages) {
  const adjust = draftAdjust();
  const target = fitPagesOf(adjust);
  const fewer = Array.from({ length: Math.max(0, pages - 1) }, (_, i) => pages - 1 - i);
  const shrink = fewer.flatMap(n => adjustActions.items(["shrink"], { pages: n }));
  const none = { label: "Shrink to fewer pages", disabled: true, title: "The page already takes a single page", run: () => {} };
  return [
    [{ label: pagesSummary(pages).text, items: shrink.length ? shrink : [none] }],
    target && pages <= target ? adjustActions.items(["recalculate"], { pages: target }) : [],
    adjust ? adjustActions.items(["reset"], {}) : [],
  ];
}

/** The pages the preview shows the open page on, as last laid out; null in Sheet mode or while they are laid out. */
function shownPages() {
  const counted = state.pageCount;
  return state.previewMode === "pages" && counted && sameRecord(counted.target, app.previewTarget()) ? counted.pages : null;
}

/** The ▾ beside Pages, for the open page; null when the preview shows anything else. */
export function renderPagesMenu() {
  if (!isAdjustable()) return null;
  const arrow = el("button", { id: "pages-menu", className: "split-arrow", textContent: "▾", ariaHasPopup: "menu" });
  fillPagesMenu(arrow);
  if (!pageText) loadPageText().then(refreshAdjustControl);
  return arrow;
}

/** Said on the bar only when something needs a look: the page has grown past its fitPages, or it is being shrunk. */
export function renderPagesStatus() {
  const status = el("span", { id: "pages-status", className: "gap", role: "status" });
  fillPagesStatus(status);
  return status;
}

export function refreshAdjustControl() {
  const arrow = $("#pages-menu");
  if (arrow) fillPagesMenu(arrow);
  const status = $("#pages-status");
  if (status) fillPagesStatus(status);
}

function fillPagesMenu(arrow) {
  arrow.replaceChildren("▾");
  arrow.removeAttribute("aria-disabled");
  arrow.removeAttribute("aria-describedby");
  const pages = shownPages();
  const reason = state.previewMode !== "pages" ? "Switch the preview to Pages to see how many pages the page takes, and shrink it"
    : pages === null ? "The pages are being laid out" : "";
  arrow.title = reason || "How many pages the page takes, and its sizes";
  arrow.ariaLabel = "Pages and sizes";
  if (reason) {
    markUnavailable(arrow, reason);
    arrow.onclick = null;
  } else {
    arrow.onclick = () => app.showSplitMenu(arrow, menuSections(shownPages()));
  }
}

function fillPagesStatus(status) {
  const pages = isAdjustable() ? shownPages() : null;
  const summary = pages === null ? null : pagesSummary(pages);
  status.textContent = state.shrinking ? `Shrinking… ${state.shrinking.done} of ${state.shrinking.total}`
    : summary?.over ? summary.text : "";
  status.classList.toggle("over", !state.shrinking && !!summary?.over);
  status.hidden = !status.textContent;
}

/** The preview's Pages frame laid `target` out on `pages` sheets; null while a new layout is under way. */
export function notePageCount(target, pages) {
  state.pageCount = Number.isInteger(pages) ? { target, pages } : null;
  refreshAdjustControl();
}

function setShrinking(progress) {
  state.shrinking = progress;
  refreshAdjustControl();
}

/** Puts `adjust` in the open page's unsaved text as options.icv.adjust, or takes it out when null; false when the Raw view is needed. */
async function setDraftAdjust(adjust) {
  const { withPageAdjust } = await loadPageText();
  const changed = withPageAdjust(app.editorText(), adjust);
  if (changed === null) {
    banner("The page's options cannot be read as a mapping, so its sizes were left as they were; change them in the Raw view.", { error: true });
    return false;
  }
  // The pages are counted again, with the new sizes.
  notePageCount(null, null);
  app.setEditorText(changed);
  return true;
}

// How long one layout may take before shrinking gives up on it.
const MEASURE_TIMEOUT = 15000;

/**
 * Lays `html` out as printed in a frame of its own, under the preview shown,
 * and resolves to its {measureLayout} answer for `properties` (see
 * /preview-frame.js); rejects when it is not laid out in time.
 */
function measurePages(html, properties = {}) {
  const host = $("#preview-frame");
  if (!host) return Promise.reject(new Error("the preview is closed"));
  const frame = app.pagesFrame(html);
  // Kept on screen, under the preview, as browsers pause frames that are hidden.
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
      if (e.data?.ready) frame.contentWindow.postMessage({ measureLayout: { properties } }, "*");
      if (e.data?.layout) {
        finish();
        resolve(e.data.layout);
      }
    };
    window.addEventListener("message", onMessage);
    host.append(frame);
  });
}

const SIZE_NAMES = { fontSize: "text", lineHeight: "line height", margin: "margins", sectionGap: "section gap", blockGap: "block gap" };

const describeSizes = adjust => Object.entries(adjust).filter(([key]) => SIZE_NAMES[key]).map(([key, value]) => `${SIZE_NAMES[key]} ${value}`).join(", ");

/**
 * Works out the open page's own sizes that fit it on `target` pages, from the
 * theme's, laying it out as printed for each try, and puts them in its unsaved
 * text; nothing changes when it cannot fit, or when the page changes meanwhile.
 */
async function shrinkTo(target) {
  if (!isAdjustable() || whyNot()) return;
  const o = state.open;
  const text = app.editorText();
  const layOut = async (adjust, properties) => {
    const { html } = await api("/api/preview", { method: "POST", body: { page: o.id, draft: { collection: o.collection, id: o.id, yaml: text }, adjust } });
    return measurePages(html, properties);
  };
  banner("");
  // The layout at the theme's sizes comes first.
  const total = SHRINK_LAYOUTS + 1;
  setShrinking({ done: 0, total });
  try {
    const atThemeSizes = await layOut(null, SIZE_PROPERTIES);
    setShrinking({ done: 1, total });
    const outcome = await shrinkToPages({
      target,
      start: startingSizes(atThemeSizes),
      startPages: atThemeSizes.pages,
      countPages: async sizes => (await layOut(Object.keys(sizes).length ? sizes : null)).pages,
      onStep: done => setShrinking({ done: done + 1, total }),
    });
    if (!sameRecord(state.open ?? {}, o) || app.editorText() !== text) {
      banner("The page changed while it was being shrunk, so its sizes were left as they were; try again.");
      return;
    }
    await reportShrunk(outcome, target, o);
  } catch (e) {
    banner(`Could not shrink the page: ${e.message}`, { error: true });
  } finally {
    setShrinking(null);
  }
}

async function reportShrunk(outcome, target, o) {
  if (outcome.result === "cannot") {
    const useSmallest = async () => {
      if (!sameRecord(state.open ?? {}, o) || !await setDraftAdjust(outcome.smallest)) return;
      banner("The smallest sizes are in options.icv.adjust: tune them by hand, or shorten the page. Save to keep them, or Reset them from the ▾ beside Pages.");
    };
    banner(`Even at the smallest sizes (9pt text, 10mm margins), the page takes ${pagesLabel(outcome.pages)}, so its sizes were left as they were.`,
      { actions: [["Use the smallest sizes", useSmallest]] });
  } else if (outcome.result === "fitsAlready") {
    const own = draftAdjust();
    if (own && !await setDraftAdjust(null)) return;
    banner(own ? `The page fits on ${pagesLabel(target)} at the theme's sizes, so its own were taken out. Save to keep that.` : `The page fits on ${pagesLabel(target)} at the theme's sizes already.`);
  } else if (await setDraftAdjust(outcome.adjust)) {
    const changes = describeSizes(outcome.adjust);
    const early = outcome.stoppedEarly ? ` It stopped early (${outcome.stoppedEarly}), so it may have shrunk more than it had to; Recalculate to try again.` : "";
    banner(`Shrunk to fit ${pagesLabel(target)}${changes ? `: ${changes}` : ""}.${early} Save to keep it, or Reset it from the ▾ beside Pages.`);
  }
}
