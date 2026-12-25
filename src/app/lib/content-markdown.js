// Block `content` as a Markdown list, both ways, order included. A bullet
// with indented bullets under it is a heading:
//
//   - An item, in **Markdown**
//   - Core Modules            ->  {Core Modules: [Breathing Fundamentals]}
//     - Breathing Fundamentals
//
// No imports: the app loads this file in the browser too, as /content-markdown.js.

export const BULLET = /^(\s*)[-*+](?:\s+(.*))?$/;
export const INDENT = '  ';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' || typeof v === 'number';
export const indentWidth = indent => indent.replace(/\t/g, INDENT).length;
export const sameContent = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function bulletLines(text, indent, level) {
    return String(text).split('\n').map((line, i) => (i ? `${indent}${level}${line}` : `${indent}- ${line}`));
}

/** `level` is one level of nesting: two spaces, or a tab for a view that sets how wide it looks. */
export function contentToMarkdown(content, level = INDENT) {
    const lines = [];
    for (const item of content) {
        if (!isMapping(item)) {
            lines.push(...bulletLines(item, '', level));
            continue;
        }
        for (const [heading, items] of Object.entries(item)) {
            lines.push(...bulletLines(heading, '', level));
            // An empty bullet keeps a heading that has no items yet.
            lines.push(...(items.length ? items.flatMap(text => bulletLines(text, level, level)) : [`${level}- `]));
        }
    }
    return lines.join('\n');
}

/**
 * Reads the Markdown as `content`. Any bullet indented further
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
        const width = bullet ? indentWidth(bullet[1]) : 0;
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
 * `content` as markdownToContent gives it back: text items, trimmed, and one
 * heading per entry. Null when it cannot be shown as Markdown without changing it.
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

/** The bullet at `offset` in the Markdown: {text, items}, or null on a blank line. */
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
    const width = bullet ? indentWidth(bullet[1]) : 0;
    let items = 0;
    for (; next < lines.length; next++) {
        const child = BULLET.exec(lines[next]);
        if (!child) {
            continue;
        }
        if (indentWidth(child[1]) <= width) {
            break;
        }
        items++;
    }
    return { text: parts.map(p => p.trim()).filter(Boolean).join(' '), items };
}

/** How many items `content` shows in the CV: hidden headings and their items don't count. */
export function shownItemCount(content) {
    return content.reduce((n, item) => {
        if (!isMapping(item)) {
            return n + 1;
        }
        return n + Object.entries(item).reduce((m, [heading, items]) => m + (heading.startsWith('-') ? 0 : items.length), 0);
    }, 0);
}
