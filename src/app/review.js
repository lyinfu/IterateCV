// The review of a change set (see lib/changes.js): every file it creates,
// changes or deletes, as a diff of its frontmatter, before anything is written.
// Files are shown side by side, before on the left and after on the right,
// so every file in a set reads the same way. A set that only creates files,
// or only deletes them, has one side to show, so it uses the full width.
import { changedWords, diffLines, foldUnchanged, sideBySide } from '/line-diff.js';

const OPS = {
    create: { label: 'New', noun: 'new' },
    update: { label: 'Changed', noun: 'changed' },
    delete: { label: 'Deleted', noun: 'deleted' },
};
const SIGNS = { added: '+', removed: '−', same: ' ' };
// What a screen reader says for a line's sign, which only shows the state by its shape and colour.
const SPOKEN_STATES = { added: 'added', removed: 'removed', same: '' };

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
};

/** "1 new, 2 changed" */
export function changeSummary(changes) {
    return Object.entries(OPS)
        .map(([op, { noun }]) => [changes.filter(c => c.op === op).length, noun])
        .filter(([count]) => count)
        .map(([count, noun]) => `${count} ${noun}`)
        .join(', ');
}

/** Whether a change set is shown side by side: all but a set of only new files, or only deleted ones. */
export function usesTwoColumns(changes) {
    return new Set(changes.map(c => c.op)).size > 1 || changes.some(c => c.op === 'update');
}

/** The diff a change makes: a new file is all added, a deleted one all removed. */
export function changeDiff(change) {
    return diffLines(change.op === 'create' ? '' : change.before, change.op === 'delete' ? '' : change.yaml);
}

function skippedRow({ count }) {
    return el('div', { className: 'review-row review-row--skipped', textContent: `⋯ ${count} unchanged line${count === 1 ? '' : 's'}` });
}

/** A wrapped line continues under its text, after the indent and any list marker, as YAML reads. */
function hangingIndent(text) {
    const width = /^ *(?:- )*/.exec(text)[0].length;
    return width ? `padding-left: ${width}ch; text-indent: -${width}ch` : '';
}

/** A line's text, with its changed words marked when there are pieces. */
function lineText(line, pieces) {
    return pieces
        ? pieces.map(({ text, changed }) => (changed ? el('span', { className: 'review-word', textContent: text }) : text))
        : [line?.text ?? ''];
}

/** One side of a row: the line's number, its sign and its text, or blank cells when this side has no line. */
function side(line, numberOf, pieces = null) {
    const kind = line?.kind ?? 'none';
    return [
        el('span', { className: `review-no review-cell--${kind}`, textContent: line ? numberOf(line) : '' }),
        el('span', { className: `review-sign review-cell--${kind}` },
            el('span', { textContent: line ? SIGNS[kind] : '', ariaHidden: 'true' }),
            el('span', { className: 'visually-hidden', textContent: line ? SPOKEN_STATES[kind] : '' })),
        el('code', { className: `review-text review-cell--${kind}`, style: hangingIndent(line?.text ?? '') }, ...lineText(line, pieces)),
    ];
}

function sideBySideRows(lines) {
    return sideBySide(foldUnchanged(lines)).map(row => {
        if (row.kind === 'skipped') return skippedRow(row);
        const words = row.before?.kind === 'removed' && row.after?.kind === 'added' ? changedWords(row.before.text, row.after.text) : null;
        return el('div', { className: 'review-row' }, ...side(row.before, l => l.before, words?.before), ...side(row.after, l => l.after, words?.after));
    });
}

function oneSidedRows(lines, numberOf) {
    return foldUnchanged(lines).map(row => (row.kind === 'skipped' ? skippedRow(row)
        : el('div', { className: 'review-row' }, ...side(row, numberOf))));
}

function fileView(change, twoColumns) {
    const lines = changeDiff(change);
    const count = kind => lines.filter(l => l.kind === kind).length;
    return el('details', { className: `review-file review-file--${change.op}`, open: true },
        el('summary', {},
            el('span', { className: 'review-op', textContent: OPS[change.op].label }),
            el('span', { className: 'review-name', textContent: change.title ?? change.id }),
            el('span', { className: 'review-path', textContent: `${change.collection}/${change.id}.yml.md` }),
            el('span', { className: 'review-counts', textContent: `+${count('added')} −${count('removed')}` })),
        twoColumns
            ? el('div', { className: 'review-diff review-diff--split' }, ...sideBySideRows(lines))
            : el('div', { className: 'review-diff' }, ...oneSidedRows(lines, l => l.before ?? l.after)));
}

/**
 * Shows `plan` ({title, changes, warnings, notes}) in `dialog` and resolves true when
 * the changes are to be applied, false when the review is cancelled.
 */
/**
 * Shows a plan's changes. The answer is "apply", "cancel" or, given a discardLabel
 * for a red button before the others, "discard".
 */
export function reviewChanges(dialog, plan, { applyLabel = 'Apply', discardLabel } = {}) {
    return new Promise(resolve => {
        // Focus starts on the heading, not on Apply, so the notes and the diff come before the action.
        const heading = el('h2', { className: 'review-title', id: 'review-title', tabIndex: -1, textContent: plan.title });
        const list = (items, className) => (items?.length
            ? [el('ul', { className }, ...items.map(text => el('li', { textContent: text })))]
            : []);
        dialog.replaceChildren(el('form', { method: 'dialog' },
            el('div', { className: 'review-head' },
                heading,
                el('span', { className: 'review-summary', textContent: changeSummary(plan.changes) })),
            ...list(plan.notes, 'review-notes'),
            ...list(plan.warnings, 'review-warnings'),
            el('div', { className: 'review-files' }, ...plan.changes.map(change => fileView(change, usesTwoColumns(plan.changes)))),
            el('menu', {},
                ...(discardLabel ? [el('button', { value: 'discard', className: 'danger', textContent: discardLabel })] : []),
                el('button', { value: 'cancel', textContent: 'Cancel' }),
                el('button', { value: 'apply', className: 'primary', textContent: applyLabel }))));
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.returnValue = '';
        dialog.onclose = () => resolve(dialog.returnValue || 'cancel');
        dialog.showModal();
        heading.focus();
    });
}
