// The Write view: `content` as a Markdown list (see lib/content-markdown.js),
// for writing bullets as prose instead of YAML strings. It edits a target, the
// place in the editor's YAML the bullets are kept: a block's own `content`, or
// that of one entry of a page. Like the builder, it works on the editor's text:
// typing rewrites only that `content`, so Save, Revert and the preview work as
// usual.
import { dumpYaml, parseLink, parseYaml } from '/builder.js';
import { locate, replaceEntryLines, spliceEntryKey } from '/section-lines.js';
import { spliceTopLevelKey } from '/top-level-key.js';
import {
    BULLET, bulletAt, contentToMarkdown, markdownToContent, sameContent, shownItemCount, writableContent,
} from '/content-markdown.js';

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

function readYaml(text) {
    try {
        return { data: parseYaml(text) };
    } catch (e) {
        return { problem: `The YAML cannot be read, so the Write view cannot show it: ${e.message}` };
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

function readEntry(text, si, bi) {
    const { data, problem } = readYaml(text);
    if (problem) {
        return { problem };
    }
    const entry = data.sections?.[si]?.blocks?.[bi];
    if (entry === undefined) {
        return { problem: 'This entry is no longer on the page.' };
    }
    if (!isMapping(entry)) {
        return { problem: 'This entry is not a mapping of keys to values, so it has no bullets to show. Edit it in the text view.' };
    }
    if ('raw' in entry) {
        return { problem: 'This entry is raw Markdown, written as one piece rather than as bullets. Edit it in the text view.' };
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

/**
 * The page with `content` of `sections[si].blocks[bi]` replaced: only those
 * lines change when they can be found, then only the entry's lines, and only
 * failing both is the page rewritten whole, as the builder does.
 */
function withEntryContent(text, si, bi, content) {
    const page = parseYaml(text);
    const entry = page.sections[si].blocks[bi];
    if (content === undefined) {
        delete entry.content;
    } else {
        entry.content = content;
    }
    const splices = [
        () => spliceEntryKey(text, si, bi, 'content', contentLines(content)),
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
        write: (text, content) => withEntryContent(text, si, bi, content),
        line: text => locate(text, si, bi),
    };
}

// ---------- the view

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
    return node;
};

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
 * How the view shows the bullets the target inherits from `base` ({title, content}):
 * {markdown, message, copy}, where `copy` is what Override writes into the target.
 */
export function inheritedView(base, target = blockContent) {
    const content = writableContent(base.content);
    if (!content) {
        return {
            markdown: '',
            message: `The bullets inherited from “${base.title}” have a shape the Write view cannot show without changing it. Override copies them as they are, to edit in the text view.`,
            copy: base.content,
        };
    }
    return {
        markdown: contentToMarkdown(content, LEVEL),
        message: content.length
            ? `These bullets are inherited from “${base.title}”. Override to write ${target.own}, starting from a copy.`
            : `This ${target.subject} inherits its bullets from “${base.title}”, which has none yet. Override to write ${target.own}.`,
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

/**
 * Mounts the Write view in `container`, on the bullets of `target`. `ctx` connects it to the app:
 *   getText(), setText(text)   the editor's YAML
 *   loadBlock(id)              Promise of {title, content} of a stored block, resolved; null if missing
 *   showInText(line)           switches to the text view at a line (-1: just switch)
 */
export function mountWriter(container, ctx, target = blockContent) {
    const status = el('span', { className: 'w-status' });
    const actions = el('span', { className: 'w-actions' });
    const notice = el('div', { className: 'w-notice', hidden: true });
    const area = el('textarea', {
        className: 'w-text', spellcheck: true, ariaLabel: 'Bullets',
        placeholder: '- A bullet, in **Markdown**\n- A heading\n  - An item under it',
    });
    const help = el('div', { className: 'w-help', textContent: 'A bullet with indented bullets under it is a heading; start a heading with - to hide it. Tab and Shift-Tab nest and un-nest; Esc then Tab moves on.' });
    container.append(el('div', { className: 'w-bar' }, status, actions), notice, area, help);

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
        show({ message, buttons: [['Text', 'Edit the YAML in the text view', () => ctx.showInText(target.line(ctx.getText()))]] });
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
        const { markdown, message, copy } = inheritedView(base, target);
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
            showProblem('This content has a shape the Write view cannot show without changing it, such as items nested more than one level or values other than text. Edit it in the text view.');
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
