// The Write view: `content` as a Markdown list (see lib/content-markdown.js),
// for writing bullets as prose instead of YAML strings. It edits a target, the
// place in the editor's YAML the bullets are kept: a block's own `content`, or
// that of one entry of a page. Like the builder, it works on the editor's text:
// typing rewrites only that `content`, so Save, Revert and the preview work as
// usual.
import { describeEntry, dumpYaml, isWritable, parseLink, parseYaml } from '/builder.js';
import { locate, replaceEntryLines, spliceEntryKey } from '/section-lines.js';
import { spliceTopLevelKey } from '/top-level-key.js';
import {
    BULLET, bulletAt, bulletStays, contentToMarkdown, markdownToContent, moveBullet, sameContent, shownItemCount, writableContent,
} from '/content-markdown.js';
import { el } from '/ui.js';
import { actionRegistry } from '/actions.js';
import { bindShortcuts, keysLabel } from '/shortcuts.js';

// ---------- editing keys

// Nesting is shown as tabs, so CSS tab-size (writer.indentSize in config.yaml) sets how wide it looks.
const LEVEL = '\t';
const outdented = line => line.replace(/^\t|^ {1,2}/, '');

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

/**
 * Whether a keydown is Tab right after Escape, which leaves Tab to move the
 * focus on instead of nesting: the way out of the textarea for the keyboard.
 */
export function tabOutTracker() {
    let escaped = false;
    return e => {
        if (MODIFIER_KEYS.has(e.key)) {
            return false;
        }
        const tabOut = escaped && e.key === 'Tab';
        escaped = e.key === 'Escape';
        return tabOut;
    };
}

/** Replaces `start`..`end` as if typed, so the browser's undo keeps working. */
function typeText(area, text, start = area.selectionStart, end = area.selectionEnd) {
    area.focus();
    area.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, text)) {
        area.setRangeText(text, start, end, 'end');
        area.dispatchEvent(new Event('input'));
    }
}

function currentLine(area) {
    const { value, selectionStart } = area;
    const start = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const newline = value.indexOf('\n', selectionStart);
    return { start, end: newline < 0 ? value.length : newline, text: value.slice(start, newline < 0 ? value.length : newline) };
}

/** Enter starts a new bullet at the same level; on an empty bullet it moves out a level, or ends the list. */
function onEnter(area, e) {
    const line = currentLine(area);
    const bullet = BULLET.exec(line.text);
    if (!bullet || area.selectionStart !== area.selectionEnd) {
        return;
    }
    e.preventDefault();
    const indent = bullet[1];
    const text = bullet[2] ?? '';
    if (e.shiftKey) {
        typeText(area, `\n${indent}${LEVEL}`);
    } else if (!text.trim()) {
        typeText(area, indent ? `${outdented(indent)}- ` : '', line.start, line.end);
    } else if (area.selectionStart < line.end - text.length) {
        // Before the bullet's text: a new bullet above it.
        typeText(area, `${indent}- \n`, line.start, line.start);
        area.setSelectionRange(line.start + indent.length + 2, line.start + indent.length + 2);
    } else {
        typeText(area, `\n${indent}- `);
    }
}

/** Moves the bullet at the caret past the one above (`step` -1) or below (1), as typed, so undo takes it back. */
function moveBulletIn(area, step) {
    const move = moveBullet(area.value, area.selectionStart, area.selectionEnd, step);
    if (!move) {
        return;
    }
    typeText(area, move.text, move.from, move.to);
    area.setSelectionRange(move.start, move.end);
}

// Why a bullet stays where it is (see bulletStays), as the keys that would move it say.
const STAYS = {
    noBullet: 'There is no bullet here to move.',
    severalBullets: 'Select within one bullet to move it.',
    first: 'This is the first bullet.',
    last: 'This is the last bullet.',
    firstUnderHeading: 'This is the first bullet under its heading.',
    lastUnderHeading: 'This is the last bullet under its heading.',
};

const staysReason = (area, step) => STAYS[bulletStays(area.value, area.selectionStart, area.selectionEnd, step)] ?? '';

// What the keyboard does in the bullets (see /actions.js); the target is {area, editable}.
const BULLET_ACTIONS = actionRegistry([
    { id: 'moveBulletUp', label: 'Move bullet up', keys: 'Alt+ArrowUp', when: ({ editable }) => editable,
        unavailable: ({ area }) => staysReason(area, -1), run: ({ area }) => moveBulletIn(area, -1) },
    { id: 'moveBulletDown', label: 'Move bullet down', keys: 'Alt+ArrowDown', when: ({ editable }) => editable,
        unavailable: ({ area }) => staysReason(area, 1), run: ({ area }) => moveBulletIn(area, 1) },
]);

/** Tab and Shift-Tab nest and un-nest the selected lines. */
function shiftLines(area, outdent) {
    const { value, selectionStart: start, selectionEnd: end } = area;
    const from = value.lastIndexOf('\n', start - 1) + 1;
    const lastLineEnd = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end);
    const to = lastLineEnd < 0 ? value.length : lastLineEnd;
    const before = value.slice(from, to);
    const after = before.split('\n')
        .map(line => (outdent ? outdented(line) : line && LEVEL + line))
        .join('\n');
    if (after === before) {
        return;
    }
    typeText(area, after, from, to);
    if (start === end) {
        const caret = Math.max(from, start + after.split('\n')[0].length - before.split('\n')[0].length);
        area.setSelectionRange(caret, caret);
    } else {
        area.setSelectionRange(from, from + after.length);
    }
}

// ---------- targets: where the bullets are kept
//
// A target reads the editor's text as {data} (the mapping holding `content`)
// or {problem}, writes `content` back (undefined removes it), and gives the
// line to show in the text view. `subject` and `own` word its messages.

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The editor's YAML as {data}, or {problem} worded for the view that reads it. */
export function readYaml(text, view = 'Write') {
    try {
        return { data: parseYaml(text) };
    } catch (e) {
        return { problem: `The YAML cannot be read, so the ${view} view cannot show it: ${e.message}` };
    }
}

const contentLines = content => (content === undefined ? [] : dumpYaml({ content }).replace(/\s+$/, '').split('\n'));

/** A block's own bullets: the `content` key of its YAML. */
export const blockContent = {
    subject: 'variant',
    own: 'this variant’s own',
    read: readYaml,
    write: (text, content) => spliceTopLevelKey(text, 'content', contentLines(content)),
    line: () => -1,
};

/** A page's `sections[si].blocks[bi]` as {data}, or {problem}; `shown` is what the view shows of it, and `view` its name. */
export function readEntry(text, si, bi, { shown = 'bullets', view = 'Write' } = {}) {
    const { data, problem } = readYaml(text, view);
    if (problem) {
        return { problem };
    }
    const entry = data.sections?.[si]?.blocks?.[bi];
    if (entry === undefined) {
        return { problem: 'This entry is no longer on the page.' };
    }
    if (!isMapping(entry)) {
        return { problem: `This entry is not a mapping of keys to values, so it has no ${shown} to show. Edit it in the Raw view.` };
    }
    if ('raw' in entry) {
        return { problem: `This entry is raw Markdown, written as one piece rather than as ${shown}. Edit it in the Raw view.` };
    }
    return { data: entry };
}

function parsesAs(text, data) {
    try {
        return sameData(parseYaml(text), data);
    } catch {
        return false;
    }
}

/** `mapping` with `key` set to `value`, or removed when it is undefined; a new key goes before the first of `before`. */
function withKey(mapping, key, value, before) {
    const { [key]: old, ...rest } = mapping;
    if (value === undefined) {
        return rest;
    }
    if (Object.hasOwn(mapping, key)) {
        return { ...mapping, [key]: value };
    }
    const keys = Object.entries(rest);
    const at = keys.findIndex(([name]) => before.includes(name));
    keys.splice(at < 0 ? keys.length : at, 0, [key, value]);
    return Object.fromEntries(keys);
}

/**
 * The page with `key` of `sections[si].blocks[bi]` set to `value` (undefined
 * removes it), written as `lines`: only those lines change when they can be
 * found, then only the entry's lines, and only failing both is the page
 * rewritten whole, as the builder does. A missing key goes before the first
 * of `before` in the entry.
 */
export function withEntryKey(text, si, bi, key, value, lines, { before = [] } = {}) {
    const page = parseYaml(text);
    const entries = page.sections[si].blocks;
    entries[bi] = withKey(entries[bi], key, value, before);
    const entry = entries[bi];
    const splices = [
        () => spliceEntryKey(text, si, bi, key, lines, { before }),
        () => replaceEntryLines(text, si, bi, dumpYaml([entry]).replace(/\s+$/, '').split('\n')),
    ];
    for (const splice of splices) {
        const spliced = splice();
        if (spliced !== null && parsesAs(spliced, page)) {
            return spliced;
        }
    }
    return dumpYaml(page);
}

/** The bullets of a page's `sections[si].blocks[bi]`, which override those of the block it uses for this page only. */
export function entryContent(si, bi) {
    return {
        subject: 'entry',
        own: 'bullets for this page only',
        read: text => readEntry(text, si, bi),
        write: (text, content) => withEntryKey(text, si, bi, 'content', content, contentLines(content)),
        line: text => locate(text, si, bi),
    };
}

// ---------- the view

/** The YAML after typing `markdown` in the view, or null when it stays as it is (or cannot be read). */
export function yamlAfterTyping(text, markdown, target = blockContent) {
    const { data } = target.read(text);
    if (!data) {
        return null;
    }
    const content = markdownToContent(markdown);
    return sameContent(content, writableContent(data.content ?? [])) ? null : target.write(text, content);
}

/**
 * How the view shows the bullets the target inherits from `base` ({id, title, content}):
 * {markdown, message, copy}, where `copy` is what Override writes into the target.
 * `message` is a list of text and {block: id, text}, a link to the block.
 */
export function inheritedView(base, target = blockContent) {
    const source = { block: base.id, text: base.title };
    const content = writableContent(base.content);
    if (!content) {
        return {
            markdown: '',
            message: ['The bullets inherited from “', source, '” have a shape the Write view cannot show without changing it. Override copies them as they are, to edit in the Raw view.'],
            copy: base.content,
        };
    }
    return {
        markdown: contentToMarkdown(content, LEVEL),
        message: content.length
            ? ['These bullets are inherited from “', source, `”. Override to write ${target.own}, starting from a copy.`]
            : [`This ${target.subject} inherits its bullets from “`, source, `”, which has none yet. Override to write ${target.own}.`],
        copy: content,
    };
}

function statusOf(markdown, offset, focused) {
    const count = shownItemCount(markdownToContent(markdown));
    const total = `${count} ${count === 1 ? 'bullet' : 'bullets'} in the CV`;
    const bullet = focused ? bulletAt(markdown, offset) : null;
    if (!bullet) {
        return total;
    }
    if (bullet.items) {
        const items = `${bullet.items} ${bullet.items === 1 ? 'item' : 'items'}`;
        return bullet.text.startsWith('-') ? `Hidden heading · ${items}, not in the CV` : `Heading · ${items}`;
    }
    return `${bullet.text.length} characters in this bullet · ${total}`;
}

let helpCount = 0;
const nextHelpId = () => `w-help-${++helpCount}`;

/**
 * Mounts the Write view in `container`, on the bullets of `target`. `ctx` connects it to the app:
 *   getText(), setText(text)   the editor's YAML
 *   loadBlock(id)              Promise of {title, content} of a stored block, resolved; null if missing
 *   showInText(line)           switches to the text view at a line (-1: just switch)
 *   openBlock(id)              opens a stored block, such as the one bullets are inherited from
 *   locate()                   optional: shows the block of these bullets in the preview
 */
export function mountWriter(container, ctx, target = blockContent) {
    const status = el('span', { className: 'w-status' });
    const actions = el('span', { className: 'w-actions' });
    const notice = el('div', { className: 'w-notice', hidden: true });
    const area = el('textarea', {
        className: 'w-text', spellcheck: true, ariaLabel: 'Bullets',
        placeholder: '- A bullet, in **Markdown**\n- A heading\n  - An item under it',
    });
    const help = el('div', { className: 'w-help', id: nextHelpId(), hidden: true, textContent: 'A bullet with indented bullets under it is a heading; start a heading with - to hide it. Tab and Shift-Tab nest and un-nest; Esc then Tab moves on.'
        + ` ${keysLabel(BULLET_ACTIONS.keysOf('moveBulletUp'))} and ${keysLabel(BULLET_ACTIONS.keysOf('moveBulletDown'))} move a bullet, with what is under it.` });
    const helpToggle = el('button', { className: 'small', textContent: '?', title: 'How to write bullets', ariaExpanded: 'false' });
    helpToggle.setAttribute('aria-controls', help.id);
    helpToggle.onclick = () => {
        help.hidden = !help.hidden;
        helpToggle.ariaExpanded = String(!help.hidden);
    };
    const locate = ctx.locate
        ? el('button', { className: 'small', textContent: 'Locate', title: 'Scroll the preview to the block of these bullets', onclick: () => ctx.locate() })
        : null;
    container.append(el('div', { className: 'w-bar' }, status, locate, actions, helpToggle), notice, area, help);

    const isTabOut = tabOutTracker();
    let shownYaml = null;
    let editable = false;
    let renders = 0;

    function setYaml(text) {
        shownYaml = text;
        ctx.setText(text);
    }

    function updateStatus() {
        status.textContent = statusOf(area.value, area.selectionStart, editable && document.activeElement === area);
    }

    function show({ markdown = '', canEdit = false, message = '', buttons = [] }) {
        // An archived record shows its bullets, and offers nothing that would change them.
        if (ctx.readOnly) {
            canEdit = false;
            buttons = buttons.filter(([label]) => label === 'Raw');
            if (!markdown && !message) {
                message = 'No bullets yet. This is archived, so it is read-only until it is unarchived.';
            }
        }
        editable = canEdit;
        area.readOnly = !canEdit;
        area.hidden = !canEdit && !markdown;
        area.value = markdown;
        const parts = [].concat(message);
        notice.hidden = !parts.length || parts.every(part => !part);
        notice.replaceChildren(...parts.map(part => (typeof part === 'string' ? part : el('button', {
            className: 'w-link', textContent: part.text, title: 'Open this block', onclick: () => ctx.openBlock(part.block),
        }))));
        actions.replaceChildren(...buttons.map(([label, title, onclick]) => el('button', { className: 'small', textContent: label, title, onclick })));
        updateStatus();
    }

    function showProblem(message) {
        show({ message, buttons: [['Raw', 'Edit the YAML in the Raw view', () => ctx.showInText(target.line(ctx.getText()))]] });
        status.textContent = '';
    }

    function override(content) {
        ctx.setText(target.write(ctx.getText(), content));
        render();
        area.focus();
    }

    function useBase() {
        if (confirm(`Remove ${target.own}, so it shows the bullets it inherits?`)) {
            ctx.setText(target.write(ctx.getText(), undefined));
            render();
        }
    }

    async function showInherited(use, renderId) {
        show({ message: 'Loading the inherited bullets…' });
        const id = parseLink(use);
        const base = id ? await ctx.loadBlock(id) : null;
        if (renderId !== renders) {
            return;
        }
        if (!base) {
            show({
                message: `This ${target.subject} has no bullets of its own, and the block it uses cannot be found.`,
                buttons: [['Write own bullets', `Give this ${target.subject} bullets of its own`, () => override([])]],
            });
            return;
        }
        const { markdown, message, copy } = inheritedView({ ...base, id }, target);
        show({
            markdown, message,
            buttons: [['Override', `Copy these bullets into this ${target.subject} to change them`, () => override(copy)]],
        });
    }

    function render() {
        const text = ctx.getText();
        if (text === shownYaml) {
            return;
        }
        shownYaml = text;
        const renderId = ++renders;
        const { data, problem } = target.read(text);
        if (problem) {
            showProblem(problem);
            return;
        }
        const isVariant = data.use !== undefined && data.use !== null;
        if (isVariant && (data.content === undefined || data.content === null)) {
            showInherited(data.use, renderId);
            return;
        }
        const content = writableContent(data.content ?? []);
        if (!content) {
            showProblem('This content has a shape the Write view cannot show without changing it, such as items nested more than one level or values other than text. Edit it in the Raw view.');
            return;
        }
        show({
            markdown: contentToMarkdown(content, LEVEL),
            canEdit: true,
            buttons: isVariant ? [['Use inherited', `Remove ${target.own}, so it shows the bullets it inherits`, useBase]] : [],
        });
    }

    area.addEventListener('input', () => {
        if (!editable) {
            return;
        }
        const next = yamlAfterTyping(ctx.getText(), area.value, target);
        if (next !== null) {
            setYaml(next);
        }
        updateStatus();
    });
    area.addEventListener('keydown', e => {
        if (!editable || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || isTabOut(e)) {
            return;
        }
        if (e.key === 'Enter') {
            onEnter(area, e);
        } else if (e.key === 'Tab') {
            e.preventDefault();
            shiftLines(area, e.shiftKey);
        }
    });
    bindShortcuts(area, BULLET_ACTIONS, () => ({ area, editable }));
    area.addEventListener('focus', () => {
        if (editable && !area.value) {
            typeText(area, '- ');
        }
    });
    for (const event of ['keyup', 'click', 'focus', 'blur']) {
        area.addEventListener(event, updateStatus);
    }

    render();
    return { render };
}

// ---------- a page: one entry at a time

function entryState(entry) {
    if (!isMapping(entry)) {
        return 'not a block';
    }
    if ('raw' in entry) {
        return 'Markdown';
    }
    if (entry.use === undefined || entry.use === null) {
        return 'in this page';
    }
    return entry.content === undefined || entry.content === null ? 'inherited' : 'own bullets';
}

/** What tells an entry apart when others move: the block it uses, or for one written in the page, its keys but the bullets. */
function entryKey(entry) {
    if (!isMapping(entry)) {
        return JSON.stringify(entry);
    }
    if (entry.use !== undefined && entry.use !== null) {
        return `use ${entry.use}`;
    }
    const { content, ...keys } = entry;
    return JSON.stringify(keys);
}

/**
 * The page's entries grouped by section, as the picker lists them:
 * [{title, entries: [{si, bi, key, label, state, writable}]}]. `describe(entry)` names an entry,
 * and `stateOf(entry)` says what the view shows of it.
 */
export function pageOutline(page, describe, stateOf = entryState) {
    const sections = Array.isArray(page.sections) ? page.sections : [];
    return sections.map((section, si) => ({
        title: isMapping(section) && section.title ? String(section.title) : `Section ${si + 1}, untitled`,
        entries: (Array.isArray(section?.blocks) ? section.blocks : []).map((entry, bi) => ({
            si, bi, key: entryKey(entry), label: describe(entry).label, state: stateOf(entry), writable: isWritable(entry),
        })),
    }));
}

/**
 * The entry a selection {si, bi, key} points at once the page has changed: the
 * one in its place while it is the same entry, else the nearest with its key,
 * else the one in its place or the nearest that can be written. A selection
 * without a key is taken by place. The entry asked for is kept even when it
 * cannot be written, such as raw Markdown picked in the preview, so the view
 * can say why; with nothing asked for, the first that can be written. Null
 * when there is no such entry.
 */
export function followSelection(outline, selection) {
    const entries = outline.flatMap(section => section.entries);
    const writable = entries.filter(entry => entry.writable);
    if (!selection) {
        return writable[0] ?? null;
    }
    const inPlace = entries.find(entry => entry.si === selection.si && entry.bi === selection.bi);
    if (inPlace && (selection.key === undefined || inPlace.key === selection.key)) {
        return inPlace;
    }
    const distance = entry => Math.abs(entry.si - selection.si) * 1000 + Math.abs(entry.bi - selection.bi);
    const nearest = candidates => (candidates.length ? candidates.reduce((a, b) => (distance(b) < distance(a) ? b : a)) : null);
    const sameKey = entries.filter(entry => entry.key === selection.key);
    return nearest(sameKey) ?? (inPlace?.writable ? inPlace : nearest(writable));
}

/**
 * Mounts the Write view of a page in `container`: one entry's bullets at a
 * time, picked by section. `ctx` is as for mountWriter, with:
 *   blockInfo(id), typeName(typeId), blockTitle(block)   for naming entries, as in the builder
 *   getSelection(), setSelection(s)   the entry shown, {si, bi, key}, kept by the app
 *   locate(marker)                    optional: shows the entry in the preview, as {entry: "si:bi"}
 */
export function mountPageWriter(container, ctx) {
    return mountEntryPicker(container, ctx, {
        view: 'Write',
        pickerLabel: 'Entry to write',
        emptyMessage: 'This page has no blocks with bullets to write yet. Add some in the Build view.',
        stateOf: entryState,
        mountEntry: (pane, entryCtx, si, bi) => mountWriter(pane, entryCtx, entryContent(si, bi)),
    });
}

/**
 * Mounts a view of one page entry at a time in `container`, picked by section,
 * as the Write and the Fields views show a page. `ctx` is as for
 * mountPageWriter; `view` names the view in messages, `stateOf(entry)` says in
 * the picker what it shows of each entry, and `mountEntry(pane, ctx, si, bi)`
 * mounts the view of the entry picked, returning {render}.
 */
export function mountEntryPicker(container, ctx, { view, pickerLabel, emptyMessage, stateOf, mountEntry }) {
    const picker = el('select', { className: 'w-picker', ariaLabel: pickerLabel });
    const previous = el('button', { className: 'small', textContent: '‹', title: 'The entry before' });
    const next = el('button', { className: 'small', textContent: '›', title: 'The entry after' });
    const notice = el('div', { className: 'w-notice', hidden: true });
    const pane = el('div', { className: 'w-pane' });
    container.append(el('div', { className: 'w-bar' }, previous, picker, next), notice, pane);

    const describe = entry => describeEntry(entry, ctx);
    const entryCtx = {
        ...ctx,
        setText: text => { ctx.setText(text); render(); },
        locate: ctx.locate && (() => ctx.locate({ entry: `${shown.si}:${shown.bi}` })),
    };
    const isShown = entry => entry.si === shown?.si && entry.bi === shown?.bi;
    let entryView = null;
    let shown = null;
    let pickerSignature = '';
    let entries = [];

    function select(entry) {
        if (!entry) {
            return;
        }
        ctx.setSelection({ si: entry.si, bi: entry.bi, key: entry.key });
        render();
    }

    function fillPicker(outline, selected) {
        const signature = JSON.stringify(outline);
        if (signature !== pickerSignature) {
            pickerSignature = signature;
            picker.replaceChildren(...outline.map(section => el('optgroup', { label: section.title },
                ...section.entries.map(entry => el('option', {
                    value: `${entry.si}:${entry.bi}`, textContent: `${entry.label} · ${entry.state}`, disabled: !entry.writable,
                })))));
        }
        picker.value = selected ? `${selected.si}:${selected.bi}` : '';
        entries = outline.flatMap(section => section.entries);
        previous.disabled = !step(-1);
        next.disabled = !step(1);
    }

    /** The nearest entry that can be written before (-1) or after (1) the one shown, which itself may not be one. */
    function step(direction) {
        const at = entries.findIndex(isShown);
        if (at < 0) {
            return null;
        }
        for (let i = at + direction; i >= 0 && i < entries.length; i += direction) {
            if (entries[i].writable) {
                return entries[i];
            }
        }
        return null;
    }

    function showNotice(message, button) {
        notice.replaceChildren(message, ...(button ? [' ', button] : []));
        notice.hidden = false;
        pane.replaceChildren();
        entryView = null;
        shown = null;
    }

    function render() {
        let outline;
        try {
            outline = pageOutline(parseYaml(ctx.getText()), describe, stateOf);
        } catch (e) {
            fillPicker([], null);
            showNotice(`The YAML cannot be read, so the ${view} view cannot show it: ${e.message}`,
                el('button', { className: 'small', textContent: 'Raw', title: 'Edit the YAML in the Raw view', onclick: () => ctx.showInText(-1) }));
            return;
        }
        const selected = followSelection(outline, ctx.getSelection());
        ctx.setSelection(selected && { si: selected.si, bi: selected.bi, key: selected.key });
        const samePlace = !!shown && !!selected && isShown(selected);
        shown = selected;
        fillPicker(outline, selected);
        if (!selected) {
            showNotice(emptyMessage);
            return;
        }
        notice.hidden = true;
        if (samePlace) {
            entryView.render();
            return;
        }
        pane.replaceChildren();
        entryView = mountEntry(pane, entryCtx, selected.si, selected.bi);
    }

    picker.addEventListener('change', () => {
        const [si, bi] = picker.value.split(':').map(Number);
        select(entries.find(entry => entry.si === si && entry.bi === bi && entry.writable));
    });
    previous.addEventListener('click', () => select(step(-1)));
    next.addEventListener('click', () => select(step(1)));

    render();
    return { render };
}
