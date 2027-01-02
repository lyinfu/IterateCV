import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themeFindings } from '../src/app/lib/theme-check.js';

const size = (value, moves = true) => ({ value, moves });
const ALL_SIZES = {
    fontSize: size('10pt'), lineHeight: size('1.25'), margin: size('13mm 15mm 12mm', false), sectionGap: size('5mm'), blockGap: size('2.5mm'),
};
const UNSET = Object.fromEntries(Object.keys(ALL_SIZES).map(key => [key, size('', false)]));
const font = (family, kind) => ({ family, kind });
const messages = findings => findings.map(f => `${f.level}: ${f.message}`);

test('a theme that follows its contract, with fonts of its own, has nothing to report', () => {
    const layout = { sizes: ALL_SIZES, fontStacks: [[font('Inter', 'web'), font('sans-serif', 'generic')]] };
    assert.deepEqual(themeFindings({ contract: 1, layout }), []);
});

test('sizes a contract theme leaves unset, unused or not plain are reported', () => {
    const sizes = { ...ALL_SIZES, fontSize: size('clamp(9pt, 1vw, 11pt)'), lineHeight: size(''), margin: size(''), blockGap: size('2mm', false) };
    assert.deepEqual(messages(themeFindings({ contract: 1, layout: { sizes } })), [
        'warning: --icv-font-size is "clamp(9pt, 1vw, 11pt)": only a plain length, such as 10pt or 5mm, can be adjusted.',
        'warning: Does not set --icv-line-height, so a page cannot adjust its line height.',
        "warning: Does not set --icv-page-margin: a page's margins change in print, but not in Sheet mode.",
        'warning: Sets --icv-block-gap, but nothing in its style uses it, so a page cannot adjust the space after a block.',
    ]);
    assert.deepEqual(themeFindings({ contract: 1, layout: { sizes: { ...ALL_SIZES, lineHeight: size('normal') } } }).map(f => f.message),
        ['--icv-line-height is "normal": only a plain number can be adjusted.']);
});

test('a theme with no contract is told what it gets, or to state one', () => {
    assert.deepEqual(messages(themeFindings({ layout: { sizes: UNSET } })), ['info: States no contract, so a page can adjust its margins in print only.']);
    assert.deepEqual(messages(themeFindings({ contract: 0, layout: { sizes: { ...UNSET, fontSize: size('10pt') } } })),
        ['warning: Uses --icv-font-size but states no contract: add "contract: 1" to theme.yml so pages can adjust them.']);
});

test("fonts that are missing, failed, or only this computer's are reported once each", () => {
    const serif = [font('Cambria', 'missing'), font('Times New Roman', 'installed'), font('serif', 'generic')];
    const layout = { sizes: ALL_SIZES, fontStacks: [serif, serif, [font('Ghost', 'failed'), font('serif', 'generic')], [font('Nowhere', 'missing')]] };
    assert.deepEqual(messages(themeFindings({ contract: 1, layout })), [
        'warning: "Cambria" is not installed on this computer, so text is set in "Times New Roman".',
        'info: "Times New Roman" comes from this computer, not the theme: where it is not installed, the generic serif font is used, and the page may lay out differently. Load it with @font-face, from blob/ for example, to be sure.',
        'error: "Ghost" did not load from its @font-face, so text is set in the generic serif font.',
        'info: Text is set in the generic serif font, which differs from one computer to another.',
        "warning: \"Nowhere\" is not installed on this computer, so text is set in the browser's default font.",
    ]);
});
