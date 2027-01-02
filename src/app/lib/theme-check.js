// Findings about a theme from a page it laid out as printed, measured in the
// browser by /preview-frame.js ({measureLayout}): which sizes of the theme
// contract's base part a page can adjust, and the fonts its text is set in.
// Shared with the app, so it imports by relative path only.
import { SIZE_PROPERTIES, isPlainSize } from './adjust.js';

const SIZE_NAMES = {
    fontSize: 'its font size',
    lineHeight: 'its line height',
    margin: 'its margins',
    sectionGap: 'the space before a section',
    blockGap: 'the space after a block',
};

const NUMBER = /^\d+(\.\d+)?$/;

/** A measured value as a page would give it: a line height is a number. */
const asGiven = (key, value) => (key === 'lineHeight' && NUMBER.test(value) ? Number(value) : value);

function sizeFindings(contract, sizes) {
    const property = key => SIZE_PROPERTIES[key];
    if (!contract) {
        const used = Object.keys(SIZE_PROPERTIES).filter(key => sizes[key]?.moves);
        return used.length
            ? [{ level: 'warning', message: `Uses ${used.map(property).join(', ')} but states no contract: add "contract: 1" to theme.yml so pages can adjust them.` }]
            : [{ level: 'info', message: 'States no contract, so a page can adjust its margins in print only.' }];
    }
    return Object.keys(SIZE_PROPERTIES).flatMap(key => {
        const { value = '', moves = false } = sizes[key] ?? {};
        if (!value) {
            return key === 'margin'
                ? [{ level: 'warning', message: `Does not set ${property(key)}: a page's margins change in print, but not in Sheet mode.` }]
                : [{ level: 'warning', message: `Does not set ${property(key)}, so a page cannot adjust ${SIZE_NAMES[key]}.` }];
        }
        if (!isPlainSize(key, asGiven(key, value))) {
            return [{ level: 'warning', message: `${property(key)} is "${value}": only a plain ${key === 'lineHeight' ? 'number' : 'length, such as 10pt or 5mm,'} can be adjusted.` }];
        }
        // Print styles usually take the margins from @page, so whether the screen's use it cannot be told here.
        if (!moves && key !== 'margin') {
            return [{ level: 'warning', message: `Sets ${property(key)}, but nothing in its style uses it, so a page cannot adjust ${SIZE_NAMES[key]}.` }];
        }
        return [];
    });
}

const AVAILABLE = new Set(['web', 'installed', 'generic']);

const named = families => families.map(({ family, kind }) => (kind === 'generic' ? `the generic ${family} font` : `"${family}"`)).join(', then ');

function fontFindings(fontStacks) {
    const findings = new Map();
    const add = (level, message) => findings.set(message, { level, message });
    for (const stack of fontStacks) {
        const at = stack.findIndex(({ kind }) => AVAILABLE.has(kind));
        const used = stack[at];
        const fallback = used ? named([used]) : 'the browser\'s default font';
        for (const { family, kind } of at < 0 ? stack : stack.slice(0, at)) {
            if (kind === 'failed') {
                add('error', `"${family}" did not load from its @font-face, so text is set in ${fallback}.`);
            } else if (kind === 'missing') {
                add('warning', `"${family}" is not installed on this computer, so text is set in ${fallback}.`);
            }
        }
        const rest = at < 0 ? [] : stack.slice(at + 1);
        if (used?.kind === 'installed') {
            const elsewhere = rest.length ? `${named(rest)} is used` : 'the browser picks a font';
            add('info', `"${used.family}" comes from this computer, not the theme: where it is not installed, ${elsewhere}, and the page may lay out differently. Load it with @font-face, from blob/ for example, to be sure.`);
        }
        if (used?.kind === 'generic') {
            add('info', `Text is set in the generic ${used.family} font, which differs from one computer to another.`);
        }
    }
    return [...findings.values()];
}

/**
 * What a theme stating `contract` gets wrong or should know, from the
 * `layout` of a page it laid out in Pages mode: [{level, message}], level
 * being error, warning or info.
 */
export function themeFindings({ contract = 0, layout }) {
    return [...sizeFindings(contract, layout.sizes ?? {}), ...fontFindings(layout.fontStacks ?? [])];
}
