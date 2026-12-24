// Prepares Paged.js (/vendor/paged.polyfill.js), loaded right after it, in two places:
// - the preview's Pages mode, an iframe with scripts but no same-origin access, which talks to the app by messages;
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
  ${IN_PREVIEW ? '[data-id] { cursor: pointer; } [data-id]:hover { outline: 1px dashed #2f5d8a80; outline-offset: 2px; }' : ''}
}`;

function addScreenStyles() {
    const style = Object.assign(document.createElement('style'), { textContent: SCREEN_CSS });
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

// The app puts the remembered position in `window.previewScroll` ({x, y, key}).
// Pages appear one by one, so it is restored as they do, and reported only once
// the layout is done: until then the position is the layout's, not the user's.
const remembered = window.previewScroll ?? { x: 0, y: 0, key: null };

function restoreScroll() {
    window.scrollTo(remembered.x, remembered.y);
}

let reportQueued = false;

function reportScroll() {
    if (reportQueued) {
        return;
    }
    reportQueued = true;
    requestAnimationFrame(() => {
        reportQueued = false;
        parent.postMessage({ previewScroll: { x: window.scrollX, y: window.scrollY, key: remembered.key } }, '*');
    });
}

window.PagedConfig = {
    before() {
        addScreenStyles();
        keepSiblingRulesWithPseudoElements();
        if (IN_PREVIEW) {
            window.PagedPolyfill?.chunker?.on('renderedPage', restoreScroll);
        }
    },
    after() {
        if (PRINT_WHEN_LAID_OUT) {
            window.print();
        }
        if (IN_PREVIEW) {
            restoreScroll();
            window.addEventListener('scroll', reportScroll, { passive: true });
        }
    },
};

// Double-clicking a block opens it in the app.
document.addEventListener('dblclick', event => {
    const target = event.target.closest?.('[data-id]');
    if (target && IN_PREVIEW) {
        parent.postMessage({ openBlock: target.dataset.id }, '*');
    }
});
