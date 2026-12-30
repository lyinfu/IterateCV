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
 * "cancel", or, given a discardLabel for a red button before the others, "discard".
 * Given an `option` ({label, checked, replan}), a checkbox beside the buttons asks
 * `replan(checked)` for the plan it makes and shows that one, so the dialog always
 * shows what Apply does.
 */
export function reviewChanges(dialog, plan, { applyLabel = 'Apply', discardLabel, option } = {}) {
    return new Promise(resolve => {
        // Focus starts on the heading, not on Apply, so the notes and the diff come before the action.
        const heading = el('h2', { className: 'review-title', id: 'review-title', tabIndex: -1 });
        const head = el('div', { className: 'review-head' });
        const notes = el('div', { className: 'review-plan-notes' });
        const files = el('div', { className: 'review-files' });
        const list = (items, className) => (items?.length
            ? [el('ul', { className }, ...items.map(text => el('li', { textContent: text })))]
            : []);
        const showPlan = shown => {
            heading.textContent = shown.title;
            const twoColumns = usesTwoColumns(shown.changes);
            const showFiles = layout => files.replaceChildren(...shown.changes.map(change => fileView(change, layout)));
            showFiles(twoColumns ? chosenLayout() : 'single');
            head.replaceChildren(heading,
                el('span', { className: 'review-summary', textContent: changeSummary(shown.changes) }),
                ...(twoColumns ? [layoutSwitch(showFiles)] : []));
            notes.replaceChildren(...list(shown.notes, 'review-notes'), ...list(shown.warnings, 'review-warnings'));
        };
        showPlan(plan);
        const applyButton = el('button', { value: 'apply', className: 'primary', textContent: applyLabel });
        const optionControl = option ? [optionCheckbox(option, applyButton, showPlan)] : [];
        dialog.replaceChildren(el('form', { method: 'dialog' },
            head,
            notes,
            files,
            el('menu', {},
                ...optionControl,
                ...(discardLabel ? [el('button', { value: 'discard', className: 'danger', textContent: discardLabel })] : []),
                el('button', { value: 'cancel', textContent: 'Cancel' }),
                applyButton)));
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.returnValue = '';
        dialog.onclose = () => resolve(dialog.returnValue || 'cancel');
        dialog.showModal();
        heading.focus();
    });
}

function optionCheckbox({ label, checked, replan }, applyButton, showPlan) {
    const box = el('input', { type: 'checkbox', checked });
    const problem = el('span', { className: 'review-option-problem', role: 'status' });
    // The box keeps the focus while a plan is on its way; a click meanwhile is undone, and Apply waits.
    let planning = false;
    box.onchange = async () => {
        if (planning) {
            box.checked = !box.checked;
            return;
        }
        planning = applyButton.disabled = true;
        problem.textContent = '';
        try {
            showPlan(await replan(box.checked));
        } catch (e) {
            box.checked = !box.checked;
            problem.textContent = e.message;
        } finally {
            planning = applyButton.disabled = false;
        }
    };
    return el('span', { className: 'review-option' }, el('label', {}, box, ` ${label}`), problem);
}
