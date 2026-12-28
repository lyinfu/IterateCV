// Runs inside the preview's frame, in both modes: a sandbox with scripts but no
// same-origin access, so it talks to the app by messages only. Loaded after
// /preview-overlay.js, whose overlay it mounts, and after the app's
// `window.previewScroll` = {key, restore?}: the key goes with every position it
// reports, so a late message cannot land on another record or mode.
//
// Once the frame is ready, it says {ready}: Sheet mode once its document has
// loaded, scrolled back to `restore`; Pages mode when paged-preview.js says it is
// laid out, and the app then answers {scrollTo} and {shown}. From then on it
// reports its scroll position, with `byUser` when it follows the reader's own
// input rather than the app or the layout, answers {locate} with {located}, and
// {measurePaper} with {paper: {width, scrollbar}} (see paperWidth). Given
// {endRoom}, it leaves that many pixels below its content, so the end can
// scroll clear of what the app lays over the frame.
// A classic script, as the frame cannot load modules: it sets `globalThis.previewFrame`.

globalThis.previewFrame = (() => {
    const { key = null, restore = null } = window.previewScroll ?? {};
    const tell = message => parent.postMessage(message, '*');

    const overlay = globalThis.previewOverlay?.mountOverlay(document, {
        onOpen: marker => tell({ open: marker }),
        onWrite: marker => tell({ write: marker }),
    }) ?? null;

    // How long after the reader's input a scroll still counts as theirs.
    const USER_SCROLL_WINDOW = 500;
    let inputAt = -Infinity;
    let pointerHeld = false;
    const noteInput = () => {
        inputAt = performance.now();
    };
    for (const type of ['wheel', 'touchmove', 'keydown']) {
        window.addEventListener(type, noteInput, { capture: true, passive: true });
    }
    window.addEventListener('pointerdown', () => {
        pointerHeld = true;
    }, { capture: true });
    for (const type of ['pointerup', 'pointercancel']) {
        window.addEventListener(type, () => {
            pointerHeld = false;
            noteInput();
        }, { capture: true });
    }

    let reportQueued = false;
    let scrolledByUser = false;

    function reportScroll() {
        if (pointerHeld || performance.now() - inputAt < USER_SCROLL_WINDOW) {
            scrolledByUser = true;
        }
        if (reportQueued) {
            return;
        }
        reportQueued = true;
        requestAnimationFrame(() => {
            reportQueued = false;
            tell({ previewScroll: { x: window.scrollX, y: window.scrollY, key }, byUser: scrolledByUser });
            scrolledByUser = false;
        });
    }

    // Safari can leave a frame unpainted after it is scrolled, until it scrolls
    // again: when scrolled while out of sight and then shown, or scrolled far at
    // once, as Locate does. Moving a pixel and back in the next frame paints it.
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

    // Wider than any paper, so a sheet or page measured at it shows its own width.
    const UNBOUNDED_WIDTH = 10000;

    const inFlow = element => !['fixed', 'absolute'].includes(getComputedStyle(element).position);

    /** The widest box under `parent` that does not just fill the document's width. */
    function boundedWidth(parent) {
        const widths = [...parent.children].filter(inFlow).map(child => {
            const { width } = child.getBoundingClientRect();
            return width < UNBOUNDED_WIDTH - 1 ? width : boundedWidth(child);
        });
        return Math.max(0, ...widths);
    }

    /**
     * The width of the sheet or pages as they would be laid out with room to
     * spare, so a preview narrower than the paper still measures the paper;
     * null when nothing in the document has a width of its own.
     */
    function paperWidth() {
        const root = document.documentElement;
        const { scrollX: x, scrollY: y } = window;
        const width = root.style.width;
        root.style.width = `${UNBOUNDED_WIDTH}px`;
        const measured = boundedWidth(document.body);
        root.style.width = width;
        window.scrollTo(x, y);
        return measured || null;
    }

    let readyReported = false;

    function ready() {
        if (readyReported) {
            return;
        }
        readyReported = true;
        tell({ ready: true });
        window.addEventListener('scroll', reportScroll, { passive: true });
        reportScroll();
    }

    window.addEventListener('message', event => {
        if (event.source !== parent) {
            return;
        }
        if (event.data?.locate) {
            const located = overlay?.locate(event.data.locate) ?? false;
            if (located) {
                repaintScrolled();
            }
            tell({ located, request: event.data.request });
        }
        const to = event.data?.scrollTo;
        if (Number.isFinite(to?.x) && Number.isFinite(to?.y)) {
            window.scrollTo(to.x, to.y);
            tell({ scrolled: true });
        }
        if (event.data?.measurePaper) {
            tell({ paper: { width: paperWidth(), scrollbar: window.innerWidth - document.documentElement.clientWidth } });
        }
        if (Number.isFinite(event.data?.endRoom)) {
            document.documentElement.style.paddingBottom = `${event.data.endRoom}px`;
        }
        if (event.data?.shown) {
            repaintScrolled();
        }
    });

    /** Sheet mode: ready once the document has loaded, scrolled back to where it was. */
    function readyWhenLoaded() {
        const show = () => {
            if (Number.isFinite(restore?.x) && Number.isFinite(restore?.y)) {
                window.scrollTo(restore.x, restore.y);
            }
            ready();
        };
        if (document.readyState === 'complete') {
            show();
        } else {
            window.addEventListener('load', show, { once: true });
        }
    }

    return { ready, readyWhenLoaded };
})();
