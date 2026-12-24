// The Write view: a block's `content` as a Markdown list, for writing bullets
// as prose instead of YAML strings. A bullet with indented bullets under it is
// a heading, so the list maps to `content` both ways, order included:
//
//   - An item, in **Markdown**
//   - Core Modules            ->  {Core Modules: [Breathing Fundamentals]}
//     - Breathing Fundamentals
//
// Like the builder, it works on the editor's text: typing rewrites only the
// `content` key of the YAML, so Save, Revert and the preview work as usual.
import { dumpYaml, parseLink, parseYaml } from '/builder.js';
import { spliceTopLevelKey } from '/top-level-key.js';

const BULLET = /^(\s*)[-*+](?:\s+(.*))?$/;
const INDENT = '  ';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' || typeof v === 'number';
const widthOf = indent => indent.replace(/\t/g, INDENT).length;
const sameContent = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- Markdown <-> content

function bulletLines(text, indent) {
    return String(text).split('\n').map((line, i) => (i ? `${indent}${INDENT}${line}` : `${indent}- ${line}`));
}

export function contentToMarkdown(content) {
    const lines = [];
    for (const item of content) {
        if (!isMapping(item)) {
            lines.push(...bulletLines(item, ''));
            continue;
        }
        for (const [heading, items] of Object.entries(item)) {
            lines.push(...bulletLines(heading, ''));
            // An empty bullet keeps a heading that has no items yet.
            lines.push(...(items.length ? items.flatMap(text => bulletLines(text, INDENT)) : [`${INDENT}- `]));
        }
    }
    return lines.join('\n');
}

/**
 * Reads the Write view's Markdown as `content`. Any bullet indented further
 * than the first one belongs to the bullet above it, which becomes a heading.
 * Other lines continue the bullet above them; blank lines are ignored.
 */
export function markdownToContent(markdown) {
    const entries = [];
    let topWidth = null;
    let current = null;
    for (const line of markdown.split(/\r?\n/)) {
        if (!line.trim()) {
            continue;
        }
        const bullet = BULLET.exec(line);
        if (!bullet && current) {
            current.lines.push(line.trim());
            continue;
        }
        const width = bullet ? widthOf(bullet[1]) : 0;
        const text = (bullet ? bullet[2] ?? '' : line).trim();
        if (topWidth === null || width <= topWidth || !entries.length) {
            topWidth = topWidth === null ? width : Math.min(topWidth, width);
            current = { lines: [text], children: [] };
            entries.push(current);
        } else {
            current = { lines: [text] };
            entries[entries.length - 1].children.push(current);
        }
    }
    const textOf = entry => entry.lines.filter(Boolean).join('\n');
    return entries.flatMap(entry => {
        const text = textOf(entry);
        const items = entry.children.map(textOf).filter(Boolean);
        if (!entry.children.length) {
            return text ? [text] : [];
        }
        // Items under an empty bullet have no heading to go under.
        return text ? [{ [text]: items }] : items;
    });
}

/**
 * `content` as the Write view writes it back: text items, trimmed, and one
 * heading per entry. Null when the view cannot show it without changing it.
 */
export function writableContent(content) {
    if (!Array.isArray(content)) {
        return null;
    }
    const normal = [];
    for (const item of content) {
        if (isText(item)) {
            normal.push(String(item).trim());
        } else if (isMapping(item) && Object.values(item).every(items => Array.isArray(items) && items.every(isText))) {
            // Several headings in one entry render as consecutive groups, so they are split.
            normal.push(...Object.entries(item).map(([heading, items]) => ({ [heading.trim()]: items.map(i => String(i).trim()).filter(Boolean) })));
        } else {
            return null;
        }
    }
    const kept = normal.filter(item => item !== '');
    return sameContent(markdownToContent(contentToMarkdown(kept)), kept) ? kept : null;
}

/** The bullet at `offset` in the view's Markdown, for the status line: {text, items}, or null on a blank line. */
export function bulletAt(markdown, offset) {
    const lines = markdown.split('\n');
    let at = markdown.slice(0, offset).split('\n').length - 1;
    if (!lines[at]?.trim()) {
        return null;
    }
    while (at > 0 && !BULLET.test(lines[at])) {
        at--;
    }
    const bullet = BULLET.exec(lines[at]);
    const parts = [bullet ? bullet[2] ?? '' : lines[at]];
    let next = at + 1;
    for (; next < lines.length && !BULLET.test(lines[next]); next++) {
        parts.push(lines[next]);
    }
    const width = bullet ? widthOf(bullet[1]) : 0;
    let items = 0;
    for (; next < lines.length; next++) {
        const child = BULLET.exec(lines[next]);
        if (!child) {
            continue;
        }
        if (widthOf(child[1]) <= width) {
            break;
        }
        items++;
    }
    return { text: parts.map(p => p.trim()).filter(Boolean).join(' '), items };
}

// ---------- editing keys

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
        typeText(area, `\n${indent}${INDENT}`);
    } else if (!text.trim()) {
        typeText(area, widthOf(indent) >= INDENT.length ? `${indent.slice(INDENT.length)}- ` : '', line.start, line.end);
    } else if (area.selectionStart < line.end - text.length) {
        // Before the bullet's text: a new bullet above it.
        typeText(area, `${indent}- \n`, line.start, line.start);
        area.setSelectionRange(line.start + indent.length + 2, line.start + indent.length + 2);
    } else {
        typeText(area, `\n${indent}- `);
    }
}

/** Tab and Shift-Tab nest and un-nest the selected lines. */
function shiftLines(area, outdent) {
    const { value, selectionStart: start, selectionEnd: end } = area;
    const from = value.lastIndexOf('\n', start - 1) + 1;
    const lastLineEnd = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end);
    const to = lastLineEnd < 0 ? value.length : lastLineEnd;
    const before = value.slice(from, to);
    const after = before.split('\n')
        .map(line => (outdent ? line.replace(/^ {1,2}|^\t/, '') : line && INDENT + line))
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

// ---------- the view

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
    return node;
};

function withContent(text, content) {
    return spliceTopLevelKey(text, 'content', dumpYaml({ content }).replace(/\s+$/, '').split('\n'));
}

function withoutContent(text) {
    return spliceTopLevelKey(text, 'content', []);
}

function statusOf(markdown, offset, focused) {
    const shownCount = item => {
        if (!isMapping(item)) {
            return 1;
        }
        const [heading, items] = Object.entries(item)[0];
        return heading.startsWith('-') ? 0 : items.length;
    };
    const count = markdownToContent(markdown).reduce((n, item) => n + shownCount(item), 0);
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

/**
 * Mounts the Write view in `container`. `ctx` connects it to the app:
 *   getText(), setText(text)   the editor's YAML
 *   loadBlock(id)              Promise of {title, content} of a stored block, resolved; null if missing
 *   showInText(line)           switches to the text view at a line (-1: just switch)
 */
export function mountWriter(container, ctx) {
    const status = el('span', { className: 'w-status' });
    const actions = el('span', { className: 'w-actions' });
    const notice = el('div', { className: 'w-notice', hidden: true });
    const area = el('textarea', {
        className: 'w-text', spellcheck: true, ariaLabel: 'Bullets',
        placeholder: '- A bullet, in **Markdown**\n- A heading\n  - An item under it',
    });
    const help = el('div', { className: 'w-help', textContent: 'A bullet with indented bullets under it is a heading; start a heading with - to hide it. Tab and Shift-Tab nest and un-nest.' });
    container.append(el('div', { className: 'w-bar' }, status, actions), notice, area, help);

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
        editable = canEdit;
        area.readOnly = !canEdit;
        area.hidden = !canEdit && !markdown;
        area.value = markdown;
        notice.hidden = !message;
        notice.textContent = message;
        actions.replaceChildren(...buttons.map(([label, title, onclick]) => el('button', { className: 'small', textContent: label, title, onclick })));
        updateStatus();
    }

    function showProblem(message) {
        show({ message, buttons: [['Text', 'Edit the YAML in the text view', () => ctx.showInText(-1)]] });
        status.textContent = '';
    }

    function override(content) {
        ctx.setText(withContent(ctx.getText(), content));
        render();
        area.focus();
    }

    function useBase() {
        if (confirm('Remove this variant’s own bullets, so it shows the ones it inherits?')) {
            ctx.setText(withoutContent(ctx.getText()));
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
                message: 'This variant has no bullets of its own, and the block it uses cannot be found.',
                buttons: [['Write own bullets', 'Give this variant bullets of its own', () => override([])]],
            });
            return;
        }
        const content = writableContent(base.content) ?? [];
        show({
            markdown: contentToMarkdown(content),
            message: content.length
                ? `These bullets are inherited from “${base.title}”. Override to write this variant’s own, starting from a copy.`
                : `This variant inherits its bullets from “${base.title}”, which has none yet. Override to write this variant’s own.`,
            buttons: [['Override', 'Copy these bullets into this variant to change them', () => override(content)]],
        });
    }

    function render() {
        const text = ctx.getText();
        if (text === shownYaml) {
            return;
        }
        shownYaml = text;
        const renderId = ++renders;
        let data;
        try {
            data = parseYaml(text);
        } catch (e) {
            showProblem(`The YAML cannot be read, so the Write view cannot show it: ${e.message}`);
            return;
        }
        const isVariant = data.use !== undefined && data.use !== null;
        if (isVariant && (data.content === undefined || data.content === null)) {
            showInherited(data.use, renderId);
            return;
        }
        const content = writableContent(data.content ?? []);
        if (!content) {
            showProblem('This content has a shape the Write view cannot show without changing it, such as items nested more than one level or values other than text. Edit it in the text view.');
            return;
        }
        show({
            markdown: contentToMarkdown(content),
            canEdit: true,
            buttons: isVariant ? [['Use inherited', 'Remove this variant’s own bullets, so it shows the ones it inherits', useBase]] : [],
        });
    }

    area.addEventListener('input', () => {
        if (!editable) {
            return;
        }
        const content = markdownToContent(area.value);
        const text = ctx.getText();
        let saved = null;
        try {
            saved = writableContent(parseYaml(text).content ?? []);
        } catch {
            // Unreadable YAML is shown as a problem, never edited here.
        }
        if (!sameContent(content, saved)) {
            setYaml(withContent(text, content));
        }
        updateStatus();
    });
    area.addEventListener('keydown', e => {
        if (!editable || e.isComposing || e.altKey || e.metaKey || e.ctrlKey) {
            return;
        }
        if (e.key === 'Enter') {
            onEnter(area, e);
        } else if (e.key === 'Tab') {
            e.preventDefault();
            shiftLines(area, e.shiftKey);
        }
    });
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
