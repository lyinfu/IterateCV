// No imports: the app loads this file in the browser too, as /top-level-key.js.

const isTopKey = line => /^[^\s#-][^:]*:/.test(line);
const isBlankOrComment = line => /^\s*(#.*)?$/.test(line);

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
    // Comments right before the next key belong to it, and those at the end to no key.
    while (end - 1 > start && isBlankOrComment(lines[end - 1])) {
        end--;
    }
    return { start, end };
}

/**
 * Puts `replacement` (the YAML lines of one top-level key, or none to remove
 * it) in place of that key in YAML source, leaving everything else (comments
 * included) as written. A missing key is appended.
 */
export function spliceTopLevelKey(source, key, replacement) {
    const lines = source.replace(/\s+$/, '').split('\n');
    const range = keyRange(lines, key);
    if (!range) {
        if (!replacement.length) {
            return source;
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
