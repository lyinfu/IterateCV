// Runs inside the preview iframe in Pages mode, before Paged.js (/vendor/paged.polyfill.js).
// The iframe has scripts but no same-origin access, so it talks to the app by messages.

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

window.PagedConfig = { before: keepSiblingRulesWithPseudoElements };

// Double-clicking a block opens it in the app.
document.addEventListener('dblclick', event => {
    const target = event.target.closest?.('[data-id]');
    if (target) {
        parent.postMessage({ openBlock: target.dataset.id }, '*');
    }
});
