// A line diff of two texts (see lib/line-diff.js), as rows of numbered lines:
// side by side, before on the left and after on the right, with the changed
// words of a changed line marked; or in one column, for a text that is all
// added or all removed. Long runs of unchanged lines fold into one row.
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

/** One side of a row: the line's number, its sign and its text, or blank cells when this side has no line. */
function side(line, numberOf, pieces = null) {
    const kind = line?.kind ?? 'none';
    return [
        el('span', { className: `diff-no diff-cell--${kind}`, textContent: line ? numberOf(line) : '' }),
        el('span', { className: `diff-sign diff-cell--${kind}` },
            el('span', { textContent: line ? SIGNS[kind] : '', ariaHidden: 'true' }),
            el('span', { className: 'visually-hidden', textContent: line ? SPOKEN_STATES[kind] : '' })),
        el('code', { className: `diff-text diff-cell--${kind}`, style: hangingIndent(line?.text ?? '') }, ...lineText(line, pieces)),
    ];
}

function sideBySideRows(lines) {
    return sideBySide(foldUnchanged(lines)).map(row => {
        if (row.kind === 'skipped') return skippedRow(row);
        const words = row.before?.kind === 'removed' && row.after?.kind === 'added' ? changedWords(row.before.text, row.after.text) : null;
        return el('div', { className: 'diff-row' }, ...side(row.before, l => l.before, words?.before), ...side(row.after, l => l.after, words?.after));
    });
}

function oneSidedRows(lines) {
    return foldUnchanged(lines).map(row => (row.kind === 'skipped' ? skippedRow(row)
        : el('div', { className: 'diff-row' }, ...side(row, l => l.before ?? l.after))));
}

/** "+3 −1": how many lines `lines` (from diffLines) adds and removes. */
export function diffCounts(lines) {
    const count = kind => lines.filter(l => l.kind === kind).length;
    return `+${count('added')} −${count('removed')}`;
}

/** The rows of `lines` (from diffLines): side by side when `twoColumns`, else in one column. */
export function diffView(lines, { twoColumns }) {
    return twoColumns
        ? el('div', { className: 'diff diff--split' }, ...sideBySideRows(lines))
        : el('div', { className: 'diff' }, ...oneSidedRows(lines));
}
