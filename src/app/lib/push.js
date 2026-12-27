// Pushing a block into what uses it: each page entry and each variant that
// uses block X takes X's own fields along with its own, and uses X's base
// instead; X is then deleted. Everything renders as before.
//
// Without a base, X's page entries become blocks written in the page, and
// its variants become base blocks. X's remarks and metadata belong to X and go with it.
import { deleteChange, updateChange } from './changes.js';
import { AppError } from './errors.js';
import { parseLink } from './links.js';
import { replaceTopLevelKey, withReferences } from './port.js';
import { dumpYaml, nameOf, parseYaml } from './record.js';
import { BLOCKS, PAGES, Resolver, requireResolvable, sameData } from './resolve.js';
import { appendToTopLevelKey, spliceTopLevelKey } from './top-level-key.js';
import { INHERITED_WHEN_EMPTY, fieldNames, inReadingOrder, isMapping, overlaid, overridesOf, sets } from './block-data.js';
import { withEntriesReplaced } from './page-source.js';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const yamlLines = data => (Object.keys(data).length ? dumpYaml(data).replace(/\s+$/, '').split('\n') : []);

/** A page entry that used the pushed block: on its base instead, with the block's fields and the entry's own. */
export function pushedEntry(own, baseLink, entry) {
    return inReadingOrder({ ...overlaid(own, overridesOf(entry)), use: baseLink, remarks: entry.remarks });
}

/**
 * The variant's `fields` with the fields it gains from `own` added after its
 * own, which stay as written; rewritten whole when they cannot be added so.
 */
function withFieldsGained(source, variantFields, own, merged) {
    const gained = Object.fromEntries(Object.entries(own.fields).filter(([field]) => !Object.hasOwn(variantFields, field)));
    if (!Object.keys(gained).length) {
        return source;
    }
    const appended = appendToTopLevelKey(source, 'fields', yamlLines(gained));
    try {
        if (appended !== null && sameData(parseYaml(appended).fields, merged.fields)) {
            return appended;
        }
    } catch {
        // Falls back to rewriting `fields`.
    }
    return replaceTopLevelKey(source, 'fields', merged.fields);
}

/**
 * A variant's source once the block it uses is pushed into it, leaving what
 * it wrote as written: the keys it gains go where `use` was, the fields it
 * gains at the end of its `fields`, and an empty `content` or `type` it wrote,
 * which showed the pushed block's, is filled in place.
 */
export function pushedVariantSource(variant, own, baseLink) {
    const merged = overlaid(own, overridesOf(variant.data));
    const gained = Object.fromEntries(Object.entries(merged).filter(([key]) => !Object.hasOwn(variant.data, key)));
    let yaml = variant.yaml;
    if (isMapping(variant.data.fields) && isMapping(own.fields)) {
        yaml = withFieldsGained(yaml, variant.data.fields, own, merged);
    } else if (Object.hasOwn(variant.data, 'fields') && isMapping(own.fields)) {
        yaml = replaceTopLevelKey(yaml, 'fields', merged.fields);
    }
    for (const key of INHERITED_WHEN_EMPTY) {
        if (Object.hasOwn(variant.data, key) && !sets(variant.data, key) && sets(own, key)) {
            yaml = replaceTopLevelKey(yaml, key, own[key]);
        }
    }
    return spliceTopLevelKey(yaml, 'use', yamlLines(inReadingOrder({ ...gained, use: baseLink })));
}

function pageWithoutBlock(store, page, id, own, baseLink, warnings) {
    const sections = structuredClone(page.data.sections);
    const replacements = [];
    sections.forEach((section, si) => (Array.isArray(section?.blocks) ? section.blocks : []).forEach((entry, ei) => {
        if (isMapping(entry) && parseLink(entry.use) === id) {
            section.blocks[ei] = pushedEntry(own, baseLink, entry);
            replacements.push({ section: si, entry: ei, value: section.blocks[ei] });
        }
    }));
    let yaml = withEntriesReplaced(page.yaml, replacements, sections);
    if (page.data.references !== undefined) {
        const refreshed = withReferences(store, { ...page.data, sections });
        yaml = replaceTopLevelKey(yaml, 'references', refreshed.data.references);
        warnings.push(...refreshed.warnings);
    }
    return { yaml, entries: replacements.length };
}

/**
 * A change set that pushes block record `block` into the page entries and
 * variants that use it, then deletes it. Pages with `references` get them
 * refreshed, so they hold copies of what the entries now use.
 */
export function planPushBlock(store, block) {
    if (block.error) {
        throw new AppError(`block "${block.id}" cannot be read: ${block.error}`);
    }
    requireResolvable(store, block.id, 'Pushing a block');
    const { pages, blocks: variants } = new Resolver(store).usedBy(block.id);
    if (!pages.length && !variants.length) {
        throw new AppError(`nothing uses "${block.id}", so there is nothing to push it into; Delete removes it`);
    }
    const { use: baseLink, remarks, metadata: _record, ...own } = block.data;
    const warnings = [];
    let entries = 0;
    const pageChanges = pages.map(id => {
        const page = store.get(PAGES, id);
        const pushed = pageWithoutBlock(store, page, block.id, own, baseLink, warnings);
        entries += pushed.entries;
        return updateChange(page, pushed.yaml);
    });
    const variantChanges = variants.map(id => {
        const variant = store.get(BLOCKS, id);
        return updateChange(variant, pushedVariantSource(variant, own, baseLink));
    });
    const name = nameOf(block);
    const targets = [entries && plural(entries, 'page entry', 'page entries'), variants.length && plural(variants.length, 'variant', 'variants')].filter(Boolean);
    const fields = fieldNames(own);
    const notes = [
        `${fields.length ? `Copies the fields of “${name}” (${fields.join(', ')})` : `“${name}” has no fields of its own; it is taken out`} into ${targets.join(' and ')}, which no longer follow it, then deletes it.`,
        ...(baseLink === undefined ? [`It has no base, so ${[
            entries && (entries === 1 ? 'its page entry becomes a block written in the page' : 'its page entries become blocks written in their pages'),
            variants.length && (variants.length === 1 ? 'its variant becomes a base block' : 'its variants become base blocks'),
        ].filter(Boolean).join(', and ')}.`] : []),
        ...(remarks === undefined ? [] : [`Its remarks are deleted with it: “${remarks}”`]),
    ];
    return {
        title: `Push ${name} into what uses it`,
        changes: [...pageChanges, ...variantChanges, deleteChange(block)],
        warnings,
        notes,
    };
}
