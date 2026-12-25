// No imports: the app loads this file in the browser too, as /top-level-key.js.

/**
 * Puts `replacement` (the YAML lines of one top-level key, or none to remove
 * it) in place of that key in YAML source, leaving everything else (comments
 * included) as written. A missing key is appended.
 */
export function spliceTopLevelKey(source, key, replacement) {
    const lines = source.replace(/\s+$/, '').split('\n');
    const isTopKey = line => /^[^\s#-][^:]*:/.test(line);
    const keyLine = new RegExp(`^(["']?)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\s*:`);
    const start = lines.findIndex(line => keyLine.test(line));
    if (start < 0) {
        if (!replacement.length) {
            return source;
        }
        return [...lines.filter((l, i) => l || i < lines.length - 1), ...replacement].join('\n') + '\n';
    }
    let end = start + 1;
    while (end < lines.length && !isTopKey(lines[end])) {
        end++;
    }
    // Comments right before the next key belong to it, and those at the end to no key.
    while (end - 1 > start && /^\s*(#.*)?$/.test(lines[end - 1])) {
        end--;
    }
    return [...lines.slice(0, start), ...replacement, ...lines.slice(end)].join('\n') + '\n';
}
