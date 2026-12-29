// A line diff of two texts (see lib/line-diff.js), as rows of numbered lines, in one of three layouts:
// split, side by side, before on the left and after on the right; inline, in one column, each removed
// line over the added one, numbered in both texts; and single, in one column numbered once, for a text
// that is all added or all removed. In split and inline, the changed words of a changed line are marked.
// Long runs of unchanged lines fold into one row.
import { changedWords, foldUnchanged, sideBySide } from '/line-diff.js';

const SIGNS = { added: '+', removed: '−', same: ' ' };
// What a screen reader says for a line's sign, which only shows the state by its shape and colour.
const SPOKEN_STATES = { added: 'added', removed: 'removed', same: '' };

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
};

function skippedRow({ count }) {
    return el('div', { className: 'diff-row diff-row--skipped', textContent: `⋯ ${count} unchanged line${count === 1 ? '' : 's'}` });
}

/** A wrapped line continues under its text, after the indent and any list marker, as YAML reads. */
function hangingIndent(text) {
    const width = /^ *(?:- )*/.exec(text)[0].length;
    return width ? `padding-left: ${width}ch; text-indent: -${width}ch` : '';
}

/** A line's text, with its changed words marked when there are pieces. */
function lineText(line, pieces) {
    return pieces
        ? pieces.map(({ text, changed }) => (changed ? el('span', { className: 'diff-word', textContent: text }) : text))
        : [line?.text ?? ''];
}

function numberCell(line, number) {
    return el('span', { className: `diff-no diff-cell--${line?.kind ?? 'none'}`, textContent: number ?? '' });
}

/** A line's sign and its text, or blank cells when there is no line. */
function signAndText(line, pieces = null) {
    const kind = line?.kind ?? 'none';
    return [
        el('span', { className: `diff-sign diff-cell--${kind}` },
            el('span', { textContent: line ? SIGNS[kind] : '', ariaHidden: 'true' }),
            el('span', { className: 'visually-hidden', textContent: line ? SPOKEN_STATES[kind] : '' })),
        el('code', { className: `diff-text diff-cell--${kind}`, style: hangingIndent(line?.text ?? '') }, ...lineText(line, pieces)),
    ];
}

/** Each changed line's pieces, by line: for a removed line and the added line it pairs with, as sideBySide pairs them. */
function changedWordsByLine(rows) {
    const byLine = new Map();
    for (const { before, after } of sideBySide(rows)) {
        const words = before?.kind === 'removed' && after?.kind === 'added' ? changedWords(before.text, after.text) : null;
        if (!words) continue;
        byLine.set(before, words.before);
        byLine.set(after, words.after);
    }
    return byLine;
}

function splitRows(lines) {
    const rows = foldUnchanged(lines);
    const words = changedWordsByLine(rows);
    return sideBySide(rows).map(row => (row.kind === 'skipped' ? skippedRow(row)
        : el('div', { className: 'diff-row' },
            numberCell(row.before, row.before?.before), ...signAndText(row.before, words.get(row.before)),
            numberCell(row.after, row.after?.after), ...signAndText(row.after, words.get(row.after)))));
}

function inlineRows(lines) {
    const rows = foldUnchanged(lines);
    const words = changedWordsByLine(rows);
    return rows.map(row => (row.kind === 'skipped' ? skippedRow(row)
        : el('div', { className: 'diff-row' }, numberCell(row, row.before), numberCell(row, row.after), ...signAndText(row, words.get(row)))));
}

function singleRows(lines) {
    return foldUnchanged(lines).map(row => (row.kind === 'skipped' ? skippedRow(row)
        : el('div', { className: 'diff-row' }, numberCell(row, row.before ?? row.after), ...signAndText(row))));
}

const LAYOUTS = { split: splitRows, inline: inlineRows, single: singleRows };
const LAYOUT_KEY = 'iteratecv.diffLayout';

/** The layout chosen for diffs of two texts, split or inline; remembered. */
export function chosenLayout() {
    return localStorage.getItem(LAYOUT_KEY) === 'inline' ? 'inline' : 'split';
}

/** Buttons that choose between split and inline, then call `onChange` with the layout chosen. */
export function layoutSwitch(onChange) {
    const group = el('div', { className: 'diff-layout-switch', role: 'group', ariaLabel: 'Diff layout' });
    for (const [layout, label, title] of [['split', 'Side by side', 'Before on the left, after on the right'], ['inline', 'Inline', 'Removed lines over the added ones']]) {
        const button = el('button', { type: 'button', textContent: label, title, onclick: () => {
            localStorage.setItem(LAYOUT_KEY, layout);
            for (const b of group.children) b.setAttribute('aria-pressed', String(b === button));
            onChange(layout);
        } });
        button.dataset.layout = layout;
        button.setAttribute('aria-pressed', String(layout === chosenLayout()));
        group.append(button);
    }
    return group;
}

/** "+3 −1": how many lines `lines` (from diffLines) adds and removes. */
export function diffCounts(lines) {
    const count = kind => lines.filter(l => l.kind === kind).length;
    return `+${count('added')} −${count('removed')}`;
}

/** The rows of `lines` (from diffLines) in `layout`: split, inline or single. */
export function diffView(lines, layout) {
    return el('div', { className: `diff diff--${layout}` }, ...LAYOUTS[layout](lines));
}
