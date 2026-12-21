// Makes a page standalone: `references` gets a complete copy of every block
// the page uses, resolved through its `use` chain, so the page renders with
// no other record present. `sections` and every other key stay as written.
// The page's `settings` control what is copied (see withReferences).
import { Resolver, findReference, isHiddenType, snapshot } from './resolve.js';
import { toLink } from './links.js';
import { dumpYaml } from './record.js';

/**
 * Replaces one top-level key in YAML source, leaving everything else (comments
 * included) as written. The key is appended when it is not there.
 */
export function replaceTopLevelKey(source, key, value) {
    const lines = source.replace(/\s+$/, '').split('\n');
    const isTopKey = line => /^[^\s#-][^:]*:/.test(line);
    const keyLine = new RegExp(`^(["']?)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\s*:`);
    const start = lines.findIndex(line => keyLine.test(line));
    const replacement = dumpYaml({ [key]: value }).replace(/\s+$/, '').split('\n');
    if (start < 0) {
        return [...lines.filter((l, i) => l || i < lines.length - 1), ...replacement].join('\n') + '\n';
    }
    let end = start + 1;
    while (end < lines.length && !isTopKey(lines[end])) {
        end++;
    }
    // Comments right before the next key belong to it.
    while (end - 1 > start && /^\s*(#.*)?$/.test(lines[end - 1]) && end < lines.length) {
        end--;
    }
    return [...lines.slice(0, start), ...replacement, ...lines.slice(end)].join('\n') + '\n';
}

/**
 * Returns the page's data with `references` rebuilt from the database.
 * `settings.hiddenTypes` leaves out copies of those types, and
 * `settings.hiddenMeta` leaves fields out of the copies. A block that cannot
 * be resolved keeps its old copy, if there is one, with a warning.
 */
export function withReferences(store, pageData) {
    const resolver = new Resolver(store);
    const settings = pageData.settings;
    const warnings = [];
    const references = {};
    for (const id of Resolver.usedIds(pageData)) {
        let block;
        try {
            block = resolver.block(id);
        } catch (e) {
            const old = findReference(pageData.references, id);
            if (old && !isHiddenType(settings, old.value?.type)) {
                references[old.key] = old.value;
                warnings.push(`${e.message}; keeping the old copy of "${id}"`);
            } else if (!old) {
                warnings.push(`${e.message}; it has no copy`);
            }
            continue;
        }
        if (!isHiddenType(settings, block.type)) {
            references[toLink(id)] = snapshot(block, settings);
        }
    }
    const { references: _old, ...rest } = pageData;
    // `references` goes last, so the part people edit stays at the top of the file.
    return { data: { ...rest, references }, warnings };
}

/** The page's frontmatter source with only `references` rewritten. */
export function refreshReferencesSource(store, record) {
    const { data, warnings } = withReferences(store, record.data);
    return { yaml: replaceTopLevelKey(record.yaml, 'references', data.references), data, warnings };
}
