// The review of a change set (see lib/changes.js): every file it creates,
// changes or deletes, as a diff of its frontmatter, before anything is written.
// Files are shown side by side, before on the left and after on the right, or
// inline, as chosen; either way every file in a set reads the same way. A set
// that only creates files, or only deletes them, has one side to show, so it
// uses the full width.
import { diffLines } from '/line-diff.js';
import { chosenLayout, diffCounts, diffView, layoutSwitch } from '/diff-view.js';

const OPS = {
    create: { label: 'New', noun: 'new' },
    update: { label: 'Changed', noun: 'changed' },
    delete: { label: 'Deleted', noun: 'deleted' },
};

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

function fileView(change, layout) {
    const lines = changeDiff(change);
    return el('details', { className: `review-file review-file--${change.op}`, open: true },
        el('summary', {},
            el('span', { className: 'review-op', textContent: OPS[change.op].label }),
            el('span', { className: 'review-name', textContent: change.title ?? change.id }),
            ...(change.archived ? [el('span', { className: 'review-archived', textContent: 'archived', title: 'This file is archived' })] : []),
            el('span', { className: 'review-path', textContent: `${change.collection}/${change.id}.icv.md` }),
            el('span', { className: 'review-counts', textContent: diffCounts(lines) })),
        diffView(lines, layout));
}

/**
 * Shows `plan` ({title, changes, warnings, notes}) in `dialog`. The answer is "apply",
 * "cancel", given a discardLabel for a red button before the others, "discard", or,
 * given an alternativeLabel for another way to do it, beside Cancel, "alternative".
 */
export function reviewChanges(dialog, plan, { applyLabel = 'Apply', discardLabel, alternativeLabel } = {}) {
    return new Promise(resolve => {
        // Focus starts on the heading, not on Apply, so the notes and the diff come before the action.
        const heading = el('h2', { className: 'review-title', id: 'review-title', tabIndex: -1, textContent: plan.title });
        const list = (items, className) => (items?.length
            ? [el('ul', { className }, ...items.map(text => el('li', { textContent: text })))]
            : []);
        const twoColumns = usesTwoColumns(plan.changes);
        const files = el('div', { className: 'review-files' });
        const showFiles = layout => files.replaceChildren(...plan.changes.map(change => fileView(change, layout)));
        showFiles(twoColumns ? chosenLayout() : 'single');
        dialog.replaceChildren(el('form', { method: 'dialog' },
            el('div', { className: 'review-head' },
                heading,
                el('span', { className: 'review-summary', textContent: changeSummary(plan.changes) }),
                ...(twoColumns ? [layoutSwitch(showFiles)] : [])),
            ...list(plan.notes, 'review-notes'),
            ...list(plan.warnings, 'review-warnings'),
            files,
            el('menu', {},
                ...(discardLabel ? [el('button', { value: 'discard', className: 'danger', textContent: discardLabel })] : []),
                el('button', { value: 'cancel', textContent: 'Cancel' }),
                ...(alternativeLabel ? [el('button', { value: 'alternative', textContent: alternativeLabel })] : []),
                el('button', { value: 'apply', className: 'primary', textContent: applyLabel }))));
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.returnValue = '';
        dialog.onclose = () => resolve(dialog.returnValue || 'cancel');
        dialog.showModal();
        heading.focus();
    });
}
