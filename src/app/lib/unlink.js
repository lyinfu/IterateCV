// Unlinking a page's blocks: each entry that uses a block becomes a block
// written in the page, the block as the database resolves it with the entry's
// overrides on top. The page then renders as before, but no longer changes
// when those blocks do, and needs no `references`.
import { updateChange } from './changes.js';
import { AppError } from './errors.js';
import { parseLink } from './links.js';
import { withEntriesReplaced } from './page-source.js';
import { replaceTopLevelKey, withReferences } from './port.js';
import { nameOf } from './record.js';
import { Resolver, findReference, snapshot } from './resolve.js';
import { spliceTopLevelKey } from './top-level-key.js';
import { inReadingOrder, isMapping, overlaid, overridesOf } from './block-data.js';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** What block `id` holds for the page: resolved from the database, or else the page's copy; null when neither has it. */
function blockFor(resolver, page, id, warnings) {
    try {
        return snapshot(resolver.block(id));
    } catch (e) {
        const copy = findReference(page.data.references, id);
        if (!copy) {
            warnings.push(`${e.message}, and the page has no copy, so its entry stays linked`);
            return null;
        }
        warnings.push(`${e.message}; its entry is written from the page's copy, which leaves out any fields its settings.references.exclude names`);
        return copy.value;
    }
}

/** A change set that writes every block the page uses into it, keeping each entry's overrides and remarks. */
export function planUnlinkBlocks(store, page) {
    if (page.error) {
        throw new AppError(`page "${page.id}" cannot be read: ${page.error}`);
    }
    const resolver = new Resolver(store);
    const sections = structuredClone(page.data.sections ?? []);
    const replacements = [];
    const warnings = [];
    const blocks = new Set();
    (Array.isArray(sections) ? sections : []).forEach((section, si) => (Array.isArray(section?.blocks) ? section.blocks : []).forEach((entry, ei) => {
        const id = isMapping(entry) ? parseLink(entry.use) : null;
        const own = id && blockFor(resolver, page, id, warnings);
        if (!own) {
            return;
        }
        section.blocks[ei] = inReadingOrder({ ...overlaid(own, overridesOf(entry)), remarks: entry.remarks });
        replacements.push({ section: si, entry: ei, value: section.blocks[ei] });
        blocks.add(id);
    }));
    const name = `“${nameOf(page)}”`;
    if (!replacements.length) {
        return { title: `Unlink the blocks of ${name}`, changes: [], warnings, notes: [`${name} uses no blocks, so there is nothing to unlink.`] };
    }
    let yaml = withEntriesReplaced(page.yaml, replacements, sections);
    const stillLinked = Resolver.usedIds({ sections }).length > 0;
    const notes = [
        `Writes ${plural(blocks.size, 'block', 'blocks')} into ${plural(replacements.length, 'entry', 'entries')} of ${name}, each with its own overrides, so the page renders as before but no longer changes when those blocks do. The blocks themselves are kept.`,
        'Remarks of the blocks stay in the blocks; the entries keep their own.',
    ];
    if (page.data.references !== undefined) {
        if (stillLinked) {
            const refreshed = withReferences(store, { ...page.data, sections });
            yaml = replaceTopLevelKey(yaml, 'references', refreshed.data.references);
            notes.push('Its references are refreshed for the entries still linked.');
        } else {
            yaml = spliceTopLevelKey(yaml, 'references', []);
            notes.push('Its references are removed: nothing in the page links to a block any more.');
        }
    }
    return { title: `Unlink the blocks of ${name}`, changes: [updateChange(page, yaml)], warnings, notes };
}
