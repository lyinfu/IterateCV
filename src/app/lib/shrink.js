// Shrink to N pages: the page's own sizes (options.icv.adjust) that fit it on N
// pages, shrinking as little as it can, from the theme's sizes towards floors
// it never goes below. One density, from 0 (the theme's sizes) to 1 (the
// floors), sets every size: the gaps give way first, then the margins, the
// line height, and the font size last. Shared with the app, so it imports by
// relative path only.
import { isPlainSize } from './adjust.js';

const PX_PER = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, rem: 16, em: 16 };
const DIGITS = { px: 1, pt: 1, pc: 2, in: 2, cm: 2, mm: 1, rem: 2, em: 2 };

// Where each size gives way along the density, [from, to).
const STAGES = {
    sectionGap: [0, 0.25],
    blockGap: [0, 0.25],
    margin: [0.25, 0.5],
    lineHeight: [0.5, 0.75],
    fontSize: [0.75, 1],
};

// The least each size may become: in pixels, as a number, or as a share of the theme's.
const FLOORS = {
    fontSize: { px: 12 },
    lineHeight: { number: 1.15 },
    margin: { px: 10 * PX_PER.mm },
    sectionGap: { share: 0.5 },
    blockGap: { share: 0.5 },
};

const LENGTH = /^(\d+(?:\.\d+)?)(px|pt|pc|in|cm|mm|rem|em)$/;
const NUMBER = /^\d+(\.\d+)?$/;

const rounded = (value, digits) => String(Number(value.toFixed(digits)));

/** `value` rounded to `digits`, rounding up instead where rounding would take it below `least`. */
function roundedNotBelow(value, least, digits) {
    const near = Number(value.toFixed(digits));
    if (near >= least) {
        return String(near);
    }
    const scale = 10 ** digits;
    return rounded(Math.ceil(least * scale - 1e-9) / scale, digits);
}

/** A length `progress` of the way from `length` to its floor, in its own unit; as it is when already at or under the floor. */
function shrinkLength(length, floor, progress) {
    const [, amount, unit] = length.match(LENGTH);
    const from = Number(amount);
    const least = floor.share !== undefined ? from * floor.share : floor.px / PX_PER[unit];
    if (from <= least) {
        return length;
    }
    return `${roundedNotBelow(from - progress * (from - least), least, DIGITS[unit])}${unit}`;
}

function shrinkSize(key, value, progress) {
    if (key === 'lineHeight') {
        const least = FLOORS.lineHeight.number;
        return value <= least ? value : Number(rounded(value - progress * (value - least), 2));
    }
    if (key === 'margin') {
        const sides = value.split(' ').map(side => shrinkLength(side, FLOORS.margin, progress));
        return sides.every(side => side === sides[0]) ? sides[0] : sides.join(' ');
    }
    return shrinkLength(value, FLOORS[key], progress);
}

/**
 * The sizes a page starts from, from its `layout` measured in Pages mode with
 * the theme's sizes (see /preview-frame.js): the margins @page gave its first
 * sheet, and each other size the theme sets to a plain value that it uses.
 */
export function startingSizes(layout) {
    const sizes = {};
    if (layout.pageMargin && layout.pageMargin.split(' ').every(side => LENGTH.test(side))) {
        sizes.margin = layout.pageMargin;
    }
    for (const key of ['fontSize', 'lineHeight', 'sectionGap', 'blockGap']) {
        const { value = '', moves = false } = layout.sizes?.[key] ?? {};
        const given = key === 'lineHeight' && NUMBER.test(value) ? Number(value) : value;
        if (moves && isPlainSize(key, given) && (key === 'lineHeight' || LENGTH.test(given))) {
            sizes[key] = given;
        }
    }
    return sizes;
}

/** The sizes at `density`, from 0 to 1, of those `start` gives: only those that change. */
export function sizesAt(start, density) {
    const sizes = {};
    for (const [key, value] of Object.entries(start)) {
        const [from, to] = STAGES[key];
        const progress = Math.min(1, Math.max(0, (density - from) / (to - from)));
        const shrunk = progress > 0 ? shrinkSize(key, value, progress) : value;
        if (shrunk !== value) {
            sizes[key] = shrunk;
        }
    }
    return sizes;
}

// Halvings of the density: about three percent apart at the end, finer than
// the sizes are rounded to tell apart on most pages, for six layouts in all.
const SEARCH_STEPS = 5;

/** How many layouts shrinkToPages may ask for. */
export const SHRINK_LAYOUTS = SEARCH_STEPS + 1;

/**
 * Finds the page's own sizes that fit it on `target` pages, from `start` (see
 * startingSizes), where `startPages` is how many it takes at the theme's
 * sizes. `countPages(sizes)` lays the page out with those sizes and resolves
 * to its number of pages. Resolves to {result, pages, adjust}: result is
 * fits (adjust being what to set, fitPages included), fitsAlready (no sizes
 * needed), or cannot (not even at the floors, which take `pages`; `smallest`
 * gives those sizes, fitPages included, for someone to tune from).
 * When a layout fails once a fit is known, the search stops there and keeps
 * the least shrinking that fitted, giving why as `stoppedEarly`; a failure
 * before then rejects. `onStep(done, total)` follows the layouts as they are done.
 */
export async function shrinkToPages({ target, start, startPages, countPages, onStep = () => {} }) {
    if (startPages <= target) {
        return { result: 'fitsAlready', pages: startPages, adjust: null };
    }
    let done = 0;
    const count = async density => {
        const pages = await countPages(sizesAt(start, density));
        onStep(++done, SHRINK_LAYOUTS);
        return pages;
    };
    const leastPages = await count(1);
    if (leastPages > target) {
        return { result: 'cannot', pages: leastPages, adjust: null, smallest: { fitPages: target, ...sizesAt(start, 1) } };
    }
    let fits = { density: 1, pages: leastPages };
    let overflows = 0;
    let stoppedEarly;
    for (let step = 0; step < SEARCH_STEPS && !stoppedEarly; step++) {
        const density = (overflows + fits.density) / 2;
        try {
            const pages = await count(density);
            if (pages <= target) {
                fits = { density, pages };
            } else {
                overflows = density;
            }
        } catch (e) {
            stoppedEarly = e.message;
        }
    }
    const shrunk = { result: 'fits', pages: fits.pages, adjust: { fitPages: target, ...sizesAt(start, fits.density) } };
    return stoppedEarly ? { ...shrunk, stoppedEarly } : shrunk;
}
