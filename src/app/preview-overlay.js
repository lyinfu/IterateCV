// The preview's overlay, the same in both preview modes: the dashed box around
// each marked block (data-id, and data-entry in a page's preview), double-click,
// and locating a block: scrolled near the top and briefly flashed. It knows
// where a block came from, never what can be done with it; the app decides.
//
// Sheet mode runs no scripts in its frame, so the app mounts this on the frame's
// document from outside. Pages mode's frame has no same-origin access, so
// paged-preview.js mounts it inside the frame and passes it on by messages.
// A classic script, since that frame cannot load modules: it sets `globalThis.previewOverlay`.

globalThis.previewOverlay = (() => {
    const MARKED = ['[data-id]', '[data-entry]'];
    const LOCATED = 'iteratecv-located';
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
}`;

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
     * Mounts the overlay on `doc`. `onOpen(marker)` is called on a double-click on
     * a marked block. Returns {locate(marker)}: scrolls the block near the top,
     * as far as the page scrolls, and flashes it, every part of it when it is
     * split across pages; false when the preview has no such block.
     */
    function mountOverlay(doc, { onOpen }) {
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
