// No imports: the app loads this file in the browser too, as /section-lines.js.
// Finds a page's sections and their entries in its YAML text, so a change to
// one entry can leave every other line as written.

const indentOf = line => line.length - line.trimStart().length;
const isBlank = line => !line.trim() || line.trimStart().startsWith('#');
const hasBlockText = (lines, start, end) => lines.slice(start, end).some(line => /(:|^\s*-)\s+[|>][-+1-9]{0,2}\s*(#.*)?$/.test(line));

/**
 * Where lines [from, to) end without the blank lines and comments after them;
 * in multi-line text (| or >), a line deeper than `indent` starting with # is text.
 */
function contentEnd(lines, from, to, indent) {
    const isTrailing = hasBlockText(lines, from, to) ? line => !line.trim() || (isBlank(line) && indentOf(line) <= indent) : isBlank;
    while (to - 1 > from && isTrailing(lines[to - 1])) {
        to--;
    }
    return to;
}

/** The indent of the keys of an entry whose first line is `line` ("- key: …"). */
const keyIndentOf = line => /^\s*-\s+/.exec(line)?.[0].length ?? indentOf(line) + 2;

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
    const end = contentEnd(lines, item.start, item.end, keyIndentOf(lines[item.start]));
    const indent = ' '.repeat(indentOf(lines[item.start]));
    return [...lines.slice(0, item.start), ...replacement.map(line => indent + line), ...lines.slice(end)].join('\n');
}

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where `key` of `sections[si].blocks[bi]` is: its lines [start, keyEnd), or
 * start at the entry's end (`end`) when it is not there, with the entry's
 * lines and the indent of its keys. Null when the entry cannot be found, is
 * written in flow style, or has the key on its first line, after the "- ".
 */
function entryKeyRange(lines, si, bi, key) {
    const item = itemOf(lines, si, bi);
    const dash = item && /^(\s*)-\s+(?=\S)/.exec(lines[item.start]);
    if (!dash || /^[{[]/.test(lines[item.start].slice(dash[0].length))) {
        return null;
    }
    const keyIndent = dash[0].length;
    const keyLine = new RegExp(`^(["']?)${escapeRegExp(key)}\\1\\s*:`);
    if (keyLine.test(lines[item.start].slice(keyIndent))) {
        return null;
    }
    const end = contentEnd(lines, item.start, item.end, keyIndent);
    const isKeyAt = i => indentOf(lines[i]) === keyIndent && keyLine.test(lines[i].trimStart());
    let start = item.start + 1;
    while (start < end && !isKeyAt(start)) {
        start++;
    }
    let keyEnd = start + 1;
    // A block sequence may be written at the key's own indent.
    const belongsToKey = line => isBlank(line) || indentOf(line) > keyIndent || /^-(\s|$)/.test(line.trimStart());
    while (keyEnd < end && belongsToKey(lines[keyEnd])) {
        keyEnd++;
    }
    return { item, end, keyIndent, start, keyEnd: contentEnd(lines, start, keyEnd, keyIndent) };
}

/** The lines of `key` of `sections[si].blocks[bi]`, at no indent, as written; none when it is not there or cannot be found line by line. */
export function entryKeyLines(text, si, bi, key) {
    const lines = text.split('\n');
    const range = entryKeyRange(lines, si, bi, key);
    if (!range || range.start >= range.end) {
        return [];
    }
    return lines.slice(range.start, range.keyEnd).map(line => line.slice(Math.min(range.keyIndent, indentOf(line))));
}

/**
 * Puts `replacement` (the YAML lines of one key at no indent, or none to
 * remove it) in place of that key of `sections[si].blocks[bi]`, leaving every
 * other line as written; a missing key is added before the first of `before`
 * on a line of its own, or at the end of the entry. Null when it cannot be
 * done line by line: the entry cannot be found, is written in flow style, or
 * has the key on its first line, after the "- ".
 */
export function spliceEntryKey(text, si, bi, key, replacement, { before = [] } = {}) {
    const lines = text.split('\n');
    const range = entryKeyRange(lines, si, bi, key);
    if (!range) {
        return null;
    }
    const { item, end, keyIndent, start, keyEnd } = range;
    const indented = replacement.map(line => ' '.repeat(keyIndent) + line);
    if (start >= end) {
        const beforeKeys = before.map(name => new RegExp(`^(["']?)${escapeRegExp(name)}\\1\\s*:`));
        const isBeforeKeyAt = i => indentOf(lines[i]) === keyIndent && beforeKeys.some(pattern => pattern.test(lines[i].trimStart()));
        let at = item.start + 1;
        while (at < end && !isBeforeKeyAt(at)) {
            at++;
        }
        return [...lines.slice(0, at), ...indented, ...lines.slice(at)].join('\n');
    }
    return [...lines.slice(0, start), ...indented, ...lines.slice(keyEnd)].join('\n');
}
