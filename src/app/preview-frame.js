// Runs inside the preview's frame, in both modes: a sandbox with scripts but no
// same-origin access, so it talks to the app by messages only. Loaded after
// /preview-overlay.js, whose overlay it mounts, and after the app's
// `window.previewScroll` = {key, restore?}: the key goes with every position it
// reports, so a late message cannot land on another record or mode.
//
// Once the frame is ready, it says {ready}: Sheet mode once its document has
// loaded, scrolled back to `restore`; Pages mode when paged-preview.js says it is
// laid out, with the number of `pages`, and the app then answers {scrollTo} and
// {shown}. From then on it reports its scroll position, with `byUser` when it
// follows the reader's own input rather than the app or the layout, answers
// {locate} with {located}, {measurePaper} with {paper: {width, scrollbar}} (see
// paperWidth), and in Pages mode {measureLayout: {properties, fonts?}, request}
// with {layout, request} (see measureLayout). Given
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

    // Where the theme's blocks, titles and sheets sit: what a size that is used moves.
    const LAID_OUT = '.pagedjs_page, .cv-page, .cv-section__title, .cv-block';

    function layoutSignature() {
        const boxes = [...document.querySelectorAll(LAID_OUT)].map(element => {
            const { left, top, width, height } = element.getBoundingClientRect();
            return [left, top, width, height].map(Math.round).join(',');
        });
        return `${document.documentElement.scrollHeight}|${boxes.join(';')}`;
    }

    // Each length doubled, so a value that is used surely moves something.
    const doubled = value => value.split(/\s+/).map(part => `calc(${part} * 2)`).join(' ');

    /**
     * Whether setting `property` to another value moves the layout away from
     * `before`, its layoutSignature; it is put back at once, so the layout is
     * `before` again for the next property.
     */
    function moves(property, value, before) {
        const root = document.documentElement;
        const own = root.style.getPropertyValue(property);
        root.style.setProperty(property, doubled(value));
        const after = layoutSignature();
        if (own) {
            root.style.setProperty(property, own);
        } else {
            root.style.removeProperty(property);
        }
        return after !== before;
    }

    const sheets = () => document.querySelectorAll('.pagedjs_page');

    /** The first sheet's margins, top right bottom left as @page set them; null when there is none. */
    function pageMargin() {
        const [sheet] = sheets();
        if (!sheet) {
            return null;
        }
        const computed = getComputedStyle(sheet);
        return ['top', 'right', 'bottom', 'left'].map(side => computed.getPropertyValue(`--pagedjs-margin-${side}`).trim()).join(' ');
    }

    const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'math', 'emoji', 'fangsong',
        'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded']);

    /** A computed font-family, as its family names, unquoted. */
    const familiesOf = list => (list.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [])
        .map(name => name.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);

    const SAMPLE_TEXT = 'mmmmmmmmmmlli WW@#';
    let sampleContext = null;

    const sampleWidth = font => {
        sampleContext ??= document.createElement('canvas').getContext('2d');
        sampleContext.font = font;
        return sampleContext.measureText(SAMPLE_TEXT).width;
    };

    const FALLBACKS = ['monospace', 'serif', 'sans-serif'];
    let fallbackWidths = null;
    // What this computer has does not change while the frame lives; whether the page's own fonts loaded may, so only this is kept.
    const installed = new Map();

    /** Whether this computer has `family`: text set in it, with a generic fallback, differs from the fallback alone. */
    function isInstalled(family) {
        if (!installed.has(family)) {
            fallbackWidths ??= FALLBACKS.map(generic => sampleWidth(`72px ${generic}`));
            installed.set(family, FALLBACKS.some((generic, at) => sampleWidth(`72px ${JSON.stringify(family)}, ${generic}`) !== fallbackWidths[at]));
        }
        return installed.get(family);
    }

    /** What `family` is: generic, web (the page's own, loaded), failed (the page's own, not loaded), installed or missing. */
    function fontKind(family) {
        if (GENERIC_FAMILIES.has(family.toLowerCase())) {
            return 'generic';
        }
        const faces = [...document.fonts].filter(face => face.family.replace(/^["']|["']$/g, '') === family);
        if (faces.some(face => face.status === 'loaded')) {
            return 'web';
        }
        if (faces.some(face => face.status === 'error')) {
            return 'failed';
        }
        return isInstalled(family) ? 'installed' : 'missing';
    }

    /** The font stacks the page's text is set in, each as its families with their kind (see fontKind). */
    function fontStacks() {
        const root = document.querySelector('.pagedjs_pages') ?? document.body;
        const lists = new Set([...root.querySelectorAll('*')]
            .filter(element => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
            .map(element => getComputedStyle(element).fontFamily));
        return [...lists].map(list => familiesOf(list).map(family => ({ family, kind: fontKind(family) })));
    }

    /**
     * The layout in Pages mode: the number of `pages`, the first one's
     * `pageMargin`, and for each of `properties` ({key: custom property}) the
     * `value` the page gives it, '' when none, and whether it `moves` the
     * layout; with `fonts`, also the `fontStacks` its text is set in. The
     * margin is usually @page's rather than a property's in print styles, so
     * it may not move here.
     */
    function measureLayout(properties, { fonts = false } = {}) {
        const { scrollX: x, scrollY: y } = window;
        const computed = getComputedStyle(document.documentElement);
        const before = layoutSignature();
        const sizes = Object.fromEntries(Object.entries(properties).map(([key, property]) => {
            const value = computed.getPropertyValue(property).trim();
            return [key, { value, moves: !!value && moves(property, value, before) }];
        }));
        window.scrollTo(x, y);
        const layout = { pages: sheets().length, pageMargin: pageMargin(), sizes };
        return fonts ? { ...layout, fontStacks: fontStacks() } : layout;
    }

    const inPagesMode = () => !!window.Paged;

    let readyReported = false;

    function ready() {
        if (readyReported) {
            return;
        }
        readyReported = true;
        tell(inPagesMode() ? { ready: true, pages: sheets().length } : { ready: true });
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
        const properties = event.data?.measureLayout?.properties;
        if (inPagesMode() && properties && typeof properties === 'object') {
            tell({ layout: measureLayout(properties, { fonts: event.data.measureLayout.fonts === true }), request: event.data.request });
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
