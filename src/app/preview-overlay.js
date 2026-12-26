// The preview's overlay, the same in both preview modes: the dashed box around
// each marked block (data-id, and data-entry in a page's preview), with a Write
// button beside it, double-click, and locating a block: scrolled near the top
// and briefly flashed. It knows where a block came from, never what can be done
// with it: every marked block gets the button, and the app decides.
//
// Sheet mode runs no scripts in its frame, so the app mounts this on the frame's
// document from outside. Pages mode's frame has no same-origin access, so
// paged-preview.js mounts it inside the frame and passes it on by messages.
// A classic script, since that frame cannot load modules: it sets `globalThis.previewOverlay`.

globalThis.previewOverlay = (() => {
    const MARKED = ['[data-id]', '[data-entry]'];
    const LOCATED = 'iteratecv-located';
    const WRITE = 'iteratecv-write';
    // Long enough to move the pointer from a block onto its button.
    const HIDE_DELAY_MS = 300;
    // Space left above a located block, so its flash shows.
    const LOCATE_GAP = 16;

    const CSS = `
@media screen {
  [data-id] { cursor: pointer; }
  ${MARKED.map(selector => `${selector}:hover`).join(', ')} { outline: 1px dashed #2f5d8a80; outline-offset: 2px; }
  .${LOCATED} { animation: ${LOCATED} 1.5s ease-out; }
  @keyframes ${LOCATED} {
    from { outline: 2px solid #2f5d8a; outline-offset: 2px; background-color: #2f5d8a1f; }
    to { outline: 2px solid #2f5d8a00; outline-offset: 2px; background-color: #2f5d8a00; }
  }
  .${WRITE} { position: fixed; z-index: 2147483647; margin: 0; padding: 1px 7px; border: 1px solid #2f5d8a; border-radius: 4px;
    background: #2f5d8a; color: #fff; font: 600 11px/1.5 system-ui, sans-serif; cursor: pointer; box-shadow: 0 1px 3px #0003; }
  .${WRITE}:hover { background: #24496d; }
  .${WRITE}[hidden] { display: none; }
}
@media print { .${WRITE} { display: none; } }`;

    const quoted = value => `"${String(value).replace(/["\\]/g, '\\$&')}"`;

    /** Where a marked element came from: {entry} in a page's preview, {id} for a stored block, or both. */
    function markerOf(element) {
        const { id, entry } = element.dataset;
        return { ...(id !== undefined && { id }), ...(entry !== undefined && { entry }) };
    }

    /** The elements of a marker: by `entry` when it has one, which tells two uses of a block apart, else by `id`. */
    function selectorFor(marker) {
        if (typeof marker?.entry === 'string') {
            return `[data-entry=${quoted(marker.entry)}]`;
        }
        return typeof marker?.id === 'string' ? `[data-id=${quoted(marker.id)}]` : null;
    }

    function flash(element) {
        element.classList.remove(LOCATED);
        // Read layout, so the animation starts again when the class comes back.
        void element.offsetWidth;
        element.classList.add(LOCATED);
        element.addEventListener('animationend', () => element.classList.remove(LOCATED), { once: true });
    }

    /**
     * Puts `button` to the left of `block`, or inside its top-left corner when
     * there is no room. Fixed to the viewport, so a theme's positioned body cannot move it.
     */
    function placeButton(button, block) {
        const rect = block.getBoundingClientRect();
        const outside = rect.left - button.offsetWidth - 4;
        button.style.left = `${outside >= 0 ? outside : rect.left + 2}px`;
        button.style.top = `${Math.max(0, outside >= 0 ? rect.top : rect.top + 2)}px`;
    }

    /** The Write button, shown beside the marked block under the pointer; `onWrite(marker)` on a click. */
    function writeButton(doc, onWrite) {
        let button = null;
        let block = null;
        let hideTimer = null;
        // Made on first use, after Paged.js has moved the page's content into its sheets.
        function ensure() {
            if (!button) {
                button = Object.assign(doc.createElement('button'), { type: 'button', className: WRITE, textContent: 'Write', title: 'Write these bullets' });
                button.addEventListener('click', event => {
                    event.stopPropagation();
                    if (block) {
                        onWrite(markerOf(block));
                    }
                });
                button.addEventListener('dblclick', event => event.stopPropagation());
                doc.body.append(button);
            }
            return button;
        }
        function keep() {
            clearTimeout(hideTimer);
            hideTimer = null;
        }
        function show(marked) {
            keep();
            block = marked;
            ensure().hidden = false;
            placeButton(button, marked);
        }
        function hide() {
            keep();
            block = null;
            if (button) {
                button.hidden = true;
            }
        }
        // Counted from when the pointer left, however it moves on.
        function hideSoon() {
            if (block && hideTimer === null) {
                hideTimer = setTimeout(hide, HIDE_DELAY_MS);
            }
        }
        // Also on moves within a block, so the button comes back there after a scroll.
        doc.addEventListener('mousemove', event => {
            if (button?.contains(event.target)) {
                keep();
                return;
            }
            const marked = event.target.closest?.(MARKED.join(', '));
            if (marked) {
                show(marked);
            } else {
                hideSoon();
            }
        });
        doc.documentElement.addEventListener('mouseleave', hideSoon);
        // It would stay where the block was; the next move of the pointer puts it back.
        doc.defaultView.addEventListener('scroll', hide, { passive: true });
    }

    /**
     * Mounts the overlay on `doc`. `onOpen(marker)` is called on a double-click on
     * a marked block, and `onWrite(marker)` on a click on its Write button.
     * Returns {locate(marker)}: scrolls the block near the top, as far as the
     * page scrolls, and flashes it, every part of it when it is split across
     * pages; false when the preview has no such block.
     */
    function mountOverlay(doc, { onOpen, onWrite }) {
        const style = Object.assign(doc.createElement('style'), { textContent: CSS });
        // Paged.js leaves such styles alone.
        style.dataset.pagedjsIgnore = '';
        doc.head.append(style);
        doc.addEventListener('dblclick', event => {
            const marked = event.target.closest?.(MARKED.join(', '));
            if (marked) {
                onOpen(markerOf(marked));
            }
        });
        writeButton(doc, onWrite);

        function locate(marker) {
            const selector = selectorFor(marker);
            const parts = selector ? [...doc.querySelectorAll(selector)] : [];
            if (!parts.length) {
                return false;
            }
            const win = doc.defaultView;
            const top = parts[0].getBoundingClientRect().top + win.scrollY - LOCATE_GAP;
            win.scrollTo(win.scrollX, Math.max(0, top));
            parts.forEach(flash);
            return true;
        }

        return { locate };
    }

    return { mountOverlay, markerOf, selectorFor };
})();
