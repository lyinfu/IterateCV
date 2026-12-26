// The preview's overlay, the same in both preview modes: the dashed box around
// each marked block (data-id, and data-entry in a page's preview), a Write button
// beside the block last clicked, double-click, and locating a block: scrolled near the top
// and briefly flashed. It knows where a block came from, never what can be done
// with it: every marked block gets the button, and the app decides.
//
// It runs inside the preview's frame in both modes, mounted by preview-frame.js,
// which passes what happens on to the app by messages. A classic script, since
// the frame, without same-origin access, cannot load modules: it sets `globalThis.previewOverlay`.

globalThis.previewOverlay = (() => {
    const MARKED = ['[data-id]', '[data-entry]'];
    const LOCATED = 'iteratecv-located';
    const WRITE = 'iteratecv-write';
    const PICKED = 'iteratecv-picked';
    // How far the pointer may stray from the block or the button, more than the gap between them.
    const NEAR_PX = 6;
    // How long the pointer may be away before the button goes, so a quick or slanted move onto it does not lose it.
    const HIDE_DELAY_MS = 400;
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
  .${WRITE} { position: fixed; z-index: 2147483647; margin: 0; padding: 0 5px; border: 1px solid #2f5d8a59; border-radius: 3px;
    background: #ffffffd9; color: #2f5d8a; font: 500 10px/15px system-ui, sans-serif; cursor: pointer;
    opacity: 0; visibility: hidden; transition: opacity .15s, visibility 0s .15s, background-color .15s, color .15s; }
  /* Hidden, it is out of the tab order and the accessibility tree too; visible at once, it then fades in. */
  .${WRITE}.is-shown { opacity: .8; visibility: visible; transition: opacity .15s, visibility 0s, background-color .15s, color .15s; }
  .${PICKED} { outline: 1px solid #2f5d8a80; outline-offset: 2px; }
  .${WRITE}:hover, .${WRITE}:focus-visible { opacity: 1; background: #2f5d8a; border-color: #2f5d8a; color: #fff; }
  .${WRITE}:focus-visible { outline: 2px solid #2f5d8a; outline-offset: 2px; }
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
        button.style.top = `${outside >= 0 ? rect.top : rect.top + 2}px`;
    }

    const isNear = (rect, x, y) => x >= rect.left - NEAR_PX && x <= rect.right + NEAR_PX && y >= rect.top - NEAR_PX && y <= rect.bottom + NEAR_PX;

    /** Whether the pointer is on the block, on its button, or in the margin between them, which it crosses to reach the button. */
    function isOnBlockOrButton(block, button, x, y) {
        const b = block.getBoundingClientRect();
        const w = button.getBoundingClientRect();
        const margin = { left: Math.min(w.left, b.left), right: b.left, top: Math.min(w.top, b.top), bottom: b.bottom };
        return isNear(b, x, y) || isNear(w, x, y) || isNear(margin, x, y);
    }

    /**
     * The Write button, shown beside a marked block once it is clicked, which
     * stays outlined; `onWrite(marker)` on a click on the button. It goes shortly
     * after the pointer leaves the block and the button, as the hover box does, so
     * the preview stays for reading; at once on a click elsewhere or Escape. It
     * follows its block as the preview scrolls.
     */
    function writeButton(doc, onWrite) {
        let button = null;
        let block = null;
        let hideTimer = null;
        // Made on first use, after Paged.js has moved the page's content into its sheets.
        function ensure() {
            if (!button) {
                button = Object.assign(doc.createElement('button'), { type: 'button', className: WRITE, textContent: 'Write', title: 'Write these bullets' });
                button.addEventListener('click', () => {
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
        // Counted from when the pointer left, however it moves on.
        function hideSoon() {
            if (block && hideTimer === null) {
                hideTimer = setTimeout(hide, HIDE_DELAY_MS);
            }
        }
        function show(marked) {
            keep();
            block?.classList.remove(PICKED);
            block = marked;
            block.classList.add(PICKED);
            placeButton(ensure(), block);
            button.classList.add('is-shown');
        }
        function hide() {
            keep();
            block?.classList.remove(PICKED);
            block = null;
            button?.classList.remove('is-shown');
        }
        doc.addEventListener('click', event => {
            if (button?.contains(event.target)) {
                return;
            }
            const marked = event.target.closest?.(MARKED.join(', '));
            if (marked) {
                show(marked);
            } else {
                hide();
            }
        });
        doc.addEventListener('mousemove', event => {
            if (!block) {
                return;
            }
            if (isOnBlockOrButton(block, button, event.clientX, event.clientY)) {
                keep();
            } else {
                hideSoon();
            }
        });
        doc.documentElement.addEventListener('mouseleave', hideSoon);
        doc.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                hide();
            }
        });
        doc.defaultView.addEventListener('scroll', () => {
            if (block) {
                placeButton(button, block);
            }
        }, { passive: true });
    }

    /**
     * Mounts the overlay on `doc`. `onOpen(marker)` is called on a double-click on
     * a marked block, and `onWrite(marker)` on a click on the Write button a click on it shows.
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
