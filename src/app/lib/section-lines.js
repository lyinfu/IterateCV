// No imports: the app loads this file in the browser too, as /section-lines.js.
// Finds a page's sections and their entries in its YAML text, so a change to
// one entry can leave every other line as written.

const indentOf = line => line.length - line.trimStart().length;
const isBlank = line => !line.trim() || line.trimStart().startsWith('#');

/**
 * The items of a block-style sequence that is the value of a key at
 * `keyIndent`, starting after line `from`: [{start, end}] line ranges.
 * Empty when the value is not a block sequence (e.g. written as [ ... ]).
 */
function sequenceItems(lines, from, to, keyIndent) {
    const items = [];
    let itemIndent = null;
    let i = from;
    for (; i < to; i++) {
        const line = lines[i];
        if (isBlank(line)) {
            continue;
        }
        const indent = indentOf(line);
        const isItem = /^-(\s|$)/.test(line.trimStart());
        if (itemIndent === null) {
            if (!isItem || indent < keyIndent) {
                return [];
            }
            itemIndent = indent;
        }
        if (indent < itemIndent || (indent === itemIndent && !isItem)) {
            break;
        }
        if (indent === itemIndent) {
            if (items.length) {
                items[items.length - 1].end = i;
            }
            items.push({ start: i, end: to });
        }
    }
    if (items.length) {
        items[items.length - 1].end = i;
    }
    return items;
}

/** The line ranges of `sections[si]`, and of its `blocks[bi]` if given; null when they cannot be found. */
function itemOf(lines, si, bi) {
    const top = lines.findIndex(l => /^sections\s*:\s*(#.*)?$/.test(l));
    const section = top < 0 ? undefined : sequenceItems(lines, top + 1, lines.length, 0)[si];
    if (!section || bi === undefined) {
        return section ?? null;
    }
    for (let i = section.start; i < section.end; i++) {
        const m = /^(\s*)(-\s+)?blocks\s*:\s*(#.*)?$/.exec(lines[i]);
        if (m) {
            const keyIndent = m[1].length + (m[2]?.length ?? 0);
            return sequenceItems(lines, i + 1, section.end, keyIndent)[bi] ?? null;
        }
    }
    return null;
}

/** The line where `sections[si]` starts, or its `blocks[bi]` if given; -1 when it cannot be found. */
export function locate(text, si, bi) {
    return itemOf(text.split('\n'), si, bi)?.start ?? -1;
}

/**
 * Puts `replacement` (YAML lines starting with "- ", at no indent) in place
 * of `sections[si].blocks[bi]`, at that entry's indent, leaving every other
 * line as written. Comments and blank lines after the entry are kept. Null
 * when the entry cannot be found, e.g. in a flow-style list.
 */
export function replaceEntryLines(text, si, bi, replacement) {
    const lines = text.split('\n');
    const item = itemOf(lines, si, bi);
    if (!item) {
        return null;
    }
    let end = item.end;
    while (end - 1 > item.start && isBlank(lines[end - 1])) {
        end--;
    }
    const indent = ' '.repeat(indentOf(lines[item.start]));
    return [...lines.slice(0, item.start), ...replacement.map(line => indent + line), ...lines.slice(end)].join('\n');
}
