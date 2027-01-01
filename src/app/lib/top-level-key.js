// No imports: the app loads this file in the browser too, as /top-level-key.js.

const isTopKey = line => /^[^\s#-][^:]*:/.test(line);
const isBlankOrComment = line => /^\s*(#.*)?$/.test(line);
const hasBlockText = (lines, start, end) => lines.slice(start, end).some(line => /(:|^\s*-)\s+[|>][-+1-9]{0,2}\s*(#.*)?$/.test(line));

/** The lines of a top-level key, [start, end), without the comments after it; null when it is not there. */
function keyRange(lines, key) {
    const keyLine = new RegExp(`^(["']?)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\s*:`);
    const start = lines.findIndex(line => keyLine.test(line));
    if (start < 0) {
        return null;
    }
    let end = start + 1;
    while (end < lines.length && !isTopKey(lines[end])) {
        end++;
    }
    // Comments right before the next key belong to it, and those at the end to no key; in multi-line text
    // (| or >), an indented line starting with # is text.
    const isTrailing = hasBlockText(lines, start, end) ? line => /^(#.*)?\s*$/.test(line) : isBlankOrComment;
    while (end - 1 > start && isTrailing(lines[end - 1])) {
        end--;
    }
    return { start, end };
}

/** The lines of a top-level key, as written; none when it is not there. */
export function topLevelKeyLines(source, key) {
    const lines = source.split('\n');
    const range = keyRange(lines, key);
    return range ? lines.slice(range.start, range.end) : [];
}

/** Where a missing key goes: before the first of `keys` there, and the comments right above it; -1 when none is. */
function insertionLine(lines, keys) {
    const starts = keys.map(key => keyRange(lines, key)?.start).filter(start => start !== undefined);
    if (!starts.length) {
        return -1;
    }
    let at = Math.min(...starts);
    while (at > 0 && /^\s*#/.test(lines[at - 1])) {
        at--;
    }
    return at;
}

/**
 * Puts `replacement` (the YAML lines of one top-level key, or none to remove
 * it) in place of that key in YAML source, leaving everything else (comments
 * included) as written. A missing key goes before the first of `before` that
 * is there, or at the end.
 */
export function spliceTopLevelKey(source, key, replacement, { before = [] } = {}) {
    const lines = source.replace(/\s+$/, '').split('\n');
    const range = keyRange(lines, key);
    if (!range) {
        if (!replacement.length) {
            return source;
        }
        const at = insertionLine(lines, before);
        if (at >= 0) {
            return [...lines.slice(0, at), ...replacement, ...lines.slice(at)].join('\n') + '\n';
        }
        return [...lines.filter((l, i) => l || i < lines.length - 1), ...replacement].join('\n') + '\n';
    }
    return [...lines.slice(0, range.start), ...replacement, ...lines.slice(range.end)].join('\n') + '\n';
}

/**
 * Adds `addition` (YAML lines at no indent) at the end of a top-level key
 * whose value is written on the lines below it, indented as the lines already
 * there. Null when the key is not there or has its value on its own line.
 */
export function appendToTopLevelKey(source, key, addition) {
    const lines = source.replace(/\s+$/, '').split('\n');
    const range = keyRange(lines, key);
    if (!range || !/:\s*(#.*)?$/.test(lines[range.start])) {
        return null;
    }
    const firstChild = lines.slice(range.start + 1, range.end).find(line => !isBlankOrComment(line));
    const indent = firstChild ? firstChild.length - firstChild.trimStart().length : 2;
    const indented = addition.map(line => ' '.repeat(indent) + line);
    return [...lines.slice(0, range.end), ...indented, ...lines.slice(range.end)].join('\n') + '\n';
}
