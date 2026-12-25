// The Write view: a block's `content` as a Markdown list (see
// lib/content-markdown.js), for writing bullets as prose instead of YAML
// strings. Like the builder, it works on the editor's text: typing rewrites
// only the `content` key of the YAML, so Save, Revert and the preview work as
// usual.
import { dumpYaml, parseLink, parseYaml } from '/builder.js';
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

/** The YAML after typing `markdown` in the view, or null when it stays as it is (or cannot be read). */
export function yamlAfterTyping(text, markdown) {
    let saved;
    try {
        saved = writableContent(parseYaml(text).content ?? []);
    } catch {
        return null;
    }
    const content = markdownToContent(markdown);
    return sameContent(content, saved) ? null : withContent(text, content);
}

/**
 * How the view shows the bullets a variant inherits from `base` ({title, content}):
 * {markdown, message, copy}, where `copy` is what Override writes into the variant.
 */
export function inheritedView(base) {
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
            ? `These bullets are inherited from “${base.title}”. Override to write this variant’s own, starting from a copy.`
            : `This variant inherits its bullets from “${base.title}”, which has none yet. Override to write this variant’s own.`,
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
        const { markdown, message, copy } = inheritedView(base);
        show({
            markdown, message,
            buttons: [['Override', 'Copy these bullets into this variant to change them', () => override(copy)]],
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
            markdown: contentToMarkdown(content, LEVEL),
            canEdit: true,
            buttons: isVariant ? [['Use inherited', 'Remove this variant’s own bullets, so it shows the ones it inherits', useBase]] : [],
        });
    }

    area.addEventListener('input', () => {
        if (!editable) {
            return;
        }
        const next = yamlAfterTyping(ctx.getText(), area.value);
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
