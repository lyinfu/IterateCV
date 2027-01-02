// Prepares Paged.js (/vendor/paged.polyfill.js), loaded right after it, in three places:
// - the preview's Pages mode, which loads /preview-frame.js before this: once the pages are laid out, it is ready;
// - /render/:page?pages, a page laid out the same way, which opens the print dialog when given `print`;
// - /render/:page?pages&sheet=N in a frame, which shows sheet N alone, as one sheet of a print set, and tells
//   the page around it {sheet: N, sheets, width, height}: how many sheets there are, and their size in mm.

const params = new URLSearchParams(location.search);
const IN_FRAME = window.parent !== window;
const SHEET = IN_FRAME ? Math.max(0, Number.parseInt(params.get('sheet'), 10) || 0) : 0;
const PRINT_WHEN_LAID_OUT = !IN_FRAME && params.has('print');

// On screen, the sheets sit on a grey desk. Centred by margins, so a sheet wider
// than the window can still be scrolled to its left edge. Paged.js leaves
// `data-pagedjs-ignore` styles alone, and its own print styles set the paper.
const SCREEN_CSS = `
@media screen {
  html, body { background: #e9e9e6; margin: 0; }
  .pagedjs_pages { display: flex; flex-direction: column; gap: 16px; width: max-content; margin: 0 auto; padding: 24px; }
  .pagedjs_page { background: #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, .12); }
}`;

// One sheet fills the frame, edge to edge; the others are hidden once laid out,
// as Paged.js measures the pages it lays out.
const SHEET_CSS = `
html, body { background: #fff; margin: 0 !important; padding: 0 !important; overflow: hidden !important; }
.pagedjs_pages { display: block; margin: 0; padding: 0; }
:root[data-icv-sheet] .pagedjs_page:not([data-icv-sheet]) { display: none; }`;

const MM_PER_PX = 25.4 / 96;

// Paged.js justifies the last line of an element split across pages, so the line
// reads on into the next page. When a page breaks between the blocks of a section,
// the section is the split element and every line within it inherits the justification.
// Only the split element's own lines keep it; with no specificity, themes still win.
const SPLIT_ALIGNMENT_CSS = `
:where([data-align-last-split-element]) * { text-align-last: auto; }`;

function addStyles(css) {
    const style = Object.assign(document.createElement('style'), { textContent: css });
    style.dataset.pagedjsIgnore = '';
    document.head.append(style);
}

const PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter', 'marker']);

const children = node => node?.children?.toArray?.() ?? [];

function targetsPseudoElement(node) {
    if (node.type === 'PseudoElementSelector') {
        return true;
    }
    // Legacy single-colon forms such as `:before` parse as pseudo-classes.
    if (node.type === 'PseudoClassSelector' && PSEUDO_ELEMENTS.has(node.name)) {
        return true;
    }
    return children(node).some(targetsPseudoElement);
}

// Paged.js moves rules with a `+` combinator onto data attributes and loses any
// pseudo-element on the way, so `span + span::before` would match nothing.
// Such rules are left as written for the browser to apply.
function keepSiblingRulesWithPseudoElements() {
    const Following = window.Paged.registeredHandlers.find(handler => handler.name === 'Following');
    if (!Following) {
        return;
    }
    const rewrite = Following.prototype.onRule;
    Following.prototype.onRule = function (ruleNode, ...rest) {
        if (targetsPseudoElement(ruleNode.prelude)) {
            return;
        }
        return rewrite.call(this, ruleNode, ...rest);
    };
}

// After an error, a layout that lays out no page for a while has stopped, and
// is shown as it is rather than holding back every later update. Errors that
// Paged.js gets past leave it laying out pages, and it reports as usual.
const STALL_MS = 1500;
let stallTimer = null;

function watchForStall() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(reportLaidOut, STALL_MS);
}

function noteProgress() {
    if (stallTimer !== null) {
        watchForStall();
    }
}

function showSheet() {
    const sheets = [...document.querySelectorAll('.pagedjs_page')];
    const shown = sheets[SHEET - 1];
    const { width = 0, height = 0 } = (shown ?? sheets[0])?.getBoundingClientRect() ?? {};
    shown?.setAttribute('data-icv-sheet', '');
    document.documentElement.setAttribute('data-icv-sheet', '');
    const mm = px => Math.round(px * MM_PER_PX * 10) / 10;
    parent.postMessage({ sheet: SHEET, sheets: sheets.length, width: mm(width), height: mm(height) }, '*');
}

let sheetShown = false;

// The pages are laid out out of sight while the previous version stays shown;
// the frame is ready (see preview-frame.js) once they are.
function reportLaidOut() {
    if (!SHEET) {
        globalThis.previewFrame?.ready();
    } else if (!sheetShown) {
        sheetShown = true;
        showSheet();
    }
}

if (IN_FRAME) {
    window.addEventListener('error', watchForStall);
    window.addEventListener('unhandledrejection', watchForStall);
}

window.PagedConfig = {
    before() {
        addStyles(SHEET ? SHEET_CSS : SCREEN_CSS);
        addStyles(SPLIT_ALIGNMENT_CSS);
        keepSiblingRulesWithPseudoElements();
        if (IN_FRAME) {
            window.PagedPolyfill?.chunker?.on('renderedPage', noteProgress);
        }
    },
    after() {
        if (PRINT_WHEN_LAID_OUT) {
            window.print();
        }
        if (IN_FRAME) {
            clearTimeout(stallTimer);
            reportLaidOut();
        }
    },
};

