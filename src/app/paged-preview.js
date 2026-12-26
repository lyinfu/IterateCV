// Prepares Paged.js (/vendor/paged.polyfill.js), loaded right after it, in two places:
// - the preview's Pages mode, an iframe with scripts but no same-origin access, which talks to the app by messages,
//   and which loads /preview-overlay.js before this;
// - /render/:page?pages, a page laid out the same way, which opens the print dialog when given `print`.

const IN_PREVIEW = window.parent !== window;
const PRINT_WHEN_LAID_OUT = !IN_PREVIEW && new URLSearchParams(location.search).has('print');

// On screen, the sheets sit on a grey desk. Centred by margins, so a sheet wider
// than the window can still be scrolled to its left edge. Paged.js leaves
// `data-pagedjs-ignore` styles alone, and its own print styles set the paper.
const SCREEN_CSS = `
@media screen {
  html, body { background: #e9e9e6; margin: 0; }
  .pagedjs_pages { display: flex; flex-direction: column; gap: 16px; width: max-content; margin: 0 auto; padding: 24px; }
  .pagedjs_page { background: #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, .12); }
}`;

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

// In the preview, the pages are laid out out of sight while the previous version
// stays shown. Once laid out, the frame says so; the app answers with the place
// to scroll to, and shows the frame once it is there. Positions are reported
// from then on, with the key the app puts in `window.previewScroll`.
const scrollKey = window.previewScroll?.key ?? null;
let laidOutReported = false;

function reportLaidOut() {
    if (laidOutReported) {
        return;
    }
    laidOutReported = true;
    parent.postMessage({ laidOut: true }, '*');
    window.addEventListener('scroll', reportScroll, { passive: true });
    reportScroll();
}

let reportQueued = false;

function reportScroll() {
    if (reportQueued) {
        return;
    }
    reportQueued = true;
    requestAnimationFrame(() => {
        reportQueued = false;
        parent.postMessage({ previewScroll: { x: window.scrollX, y: window.scrollY, key: scrollKey } }, '*');
    });
}

// Safari leaves a frame scrolled while out of sight unpainted once shown, until
// it scrolls again: moving a pixel and back, out of sight in the next frame, paints it.
function repaintScrolled() {
    const { scrollX: x, scrollY: y } = window;
    window.scrollTo(x, y > 0 ? y - 1 : y + 1);
    const nudged = window.scrollY;
    // Unless something else scrolled meanwhile, such as Locate.
    requestAnimationFrame(() => {
        if (window.scrollY === nudged) {
            window.scrollTo(x, y);
        }
    });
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

// Mounted as the layout starts; the app asks it to locate blocks only once laid out.
let overlay = null;

if (IN_PREVIEW) {
    window.addEventListener('message', event => {
        if (event.source !== parent) {
            return;
        }
        if (event.data?.locate) {
            parent.postMessage({ located: overlay?.locate(event.data.locate) ?? false, request: event.data.request }, '*');
        }
        const to = event.data?.scrollTo;
        if (Number.isFinite(to?.x) && Number.isFinite(to?.y)) {
            window.scrollTo(to.x, to.y);
            parent.postMessage({ scrolled: true }, '*');
        }
        if (event.data?.shown) {
            repaintScrolled();
        }
    });
    window.addEventListener('error', watchForStall);
    window.addEventListener('unhandledrejection', watchForStall);
}

window.PagedConfig = {
    before() {
        addStyles(SCREEN_CSS);
        addStyles(SPLIT_ALIGNMENT_CSS);
        keepSiblingRulesWithPseudoElements();
        if (IN_PREVIEW) {
            window.PagedPolyfill?.chunker?.on('renderedPage', noteProgress);
            overlay = globalThis.previewOverlay?.mountOverlay(document, {
                onOpen: marker => parent.postMessage({ open: marker }, '*'),
                onWrite: marker => parent.postMessage({ write: marker }, '*'),
            }) ?? null;
        }
    },
    after() {
        if (PRINT_WHEN_LAID_OUT) {
            window.print();
        }
        if (IN_PREVIEW) {
            clearTimeout(stallTimer);
            reportLaidOut();
        }
    },
};

