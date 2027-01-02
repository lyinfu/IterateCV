// Makes a page portable: `references` gets a complete copy of every block
// the page uses, resolved through its `use` chain, so the page renders with
// no other record present, while it still links its blocks. `sections` and
// every other key stay as written.
// The page's `settings` control what is copied (see withReferences).
import { Resolver, findReference, isExcludedType, snapshot } from './resolve.js';
import { toLink } from './links.js';
import { dumpYaml, nameOf } from './record.js';
import { spliceTopLevelKey } from './top-level-key.js';
import { updateChange } from './changes.js';
import { AppError } from './errors.js';

/**
 * Replaces one top-level key in YAML source, leaving everything else (comments
 * included) as written. The key is appended when it is not there.
 */
export function replaceTopLevelKey(source, key, value) {
    return spliceTopLevelKey(source, key, dumpYaml({ [key]: value }).replace(/\s+$/, '').split('\n'));
}

/**
 * Returns the page's data with `references` rebuilt from the database.
 * `settings.references.exclude.types` leaves out copies of those types, and
 * `.fields` leaves fields out of the copies. A block that cannot
 * be resolved keeps its old copy, if there is one, with a warning.
 * `overlay` stands in for one block, e.g. one that is only planned so far.
 */
export function withReferences(store, pageData, overlay = null) {
    const resolver = new Resolver(store, overlay);
    const settings = pageData.settings;
    const warnings = [];
    const references = {};
    for (const id of Resolver.usedIds(pageData)) {
        let block;
        try {
            block = resolver.block(id);
        } catch (e) {
            const old = findReference(pageData.references, id);
            if (old && !isExcludedType(settings, old.value?.type)) {
                references[old.key] = old.value;
                warnings.push(`${e.message}; keeping the old copy of "${id}"`);
            } else if (!old) {
                warnings.push(`${e.message}; it has no copy`);
            }
            continue;
        }
        if (!isExcludedType(settings, block.type)) {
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

// A saved file's frontmatter is read back without its final newline.
const sameSource = (a, b) => a.replace(/\s+$/, '') === b.replace(/\s+$/, '');

/** A change set that refreshes the page's `references`; empty when they are up to date. */
export function planRefreshReferences(store, record) {
    if (record.error) {
        throw new AppError(`page "${record.id}" cannot be read: ${record.error}`);
    }
    const { yaml, warnings } = refreshReferencesSource(store, record);
    return {
        title: record.data.references === undefined ? `Add references to ${nameOf(record)}` : `Refresh the references of ${nameOf(record)}`,
        changes: sameSource(yaml, record.yaml) ? [] : [updateChange(record, yaml)],
        warnings,
    };
}

/** A change set that takes the page's `references` out, once a portable copy has served; it still links its blocks. */
export function planRemoveReferences(store, record) {
    if (record.error) {
        throw new AppError(`page "${record.id}" cannot be read: ${record.error}`);
    }
    if (record.data.references === undefined) {
        throw new AppError(`${nameOf(record)} has no references to remove`);
    }
    return {
        title: `Remove the references of ${nameOf(record)}`,
        changes: [updateChange(record, spliceTopLevelKey(record.yaml, 'references', []))],
        warnings: [],
        notes: ['The page keeps linking its blocks; it no longer renders where they are missing.'],
    };
}
