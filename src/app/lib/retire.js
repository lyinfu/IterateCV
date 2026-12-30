// Retiring records: archiving, replacing and deleting, each planned as a change set.
//
// Archiving a block can take along its variants that nothing active uses;
// variants still in use stay active and keep inheriting from it. Replacing a
// block points what uses it at another block first. Deleting a block that
// something uses pushes it into what uses it first, so nothing is left with a
// broken link.
import { deleteChange, updateChange } from './changes.js';
import { AppError } from './errors.js';
import { parseLink, toLink } from './links.js';
import { withEntriesReplaced } from './page-source.js';
import { replaceTopLevelKey, withReferences } from './port.js';
import { planPushBlock } from './push.js';
import { archivedAt, nameOf, timestamp, withArchived } from './record.js';
import { BLOCKS, PAGES, Resolver, requireResolvable, resolves, unreadableUsers } from './resolve.js';
import { isMapping } from './block-data.js';

const named = record => `“${nameOf(record)}”`;
const listOf = records => records.map(named).join(', ');

function requireReadable(record, doing) {
    if (record.error) {
        throw new AppError(`"${record.id}" cannot be read, so it cannot be ${doing}: ${record.error}`);
    }
}

function archivedChange(record, archived) {
    return updateChange(record, withArchived(record.yaml, record.data, archived));
}

/**
 * The active variants of `id`, at any depth, that could retire with it: each
 * is used by no active page, and its own variants are archived or retire too.
 * Returns {retiring, staying}: the variants of `id` itself that stay are in `staying`.
 */
export function retiringVariants(store, id) {
    const resolver = new Resolver(store);
    const variantsOf = blockId => resolver.usedBy(blockId).blocks.map(v => store.get(BLOCKS, v)).filter(v => v && !v.error);
    const activePagesOf = blockId => resolver.usedBy(blockId).pages.map(p => store.get(PAGES, p)).filter(p => p && !archivedAt(p.data));
    const verdicts = new Map();
    const canRetire = (variant, seen) => {
        if (verdicts.has(variant.id)) {
            return verdicts.get(variant.id);
        }
        if (seen.has(variant.id)) {
            return false;
        }
        seen.add(variant.id);
        const retires = !activePagesOf(variant.id).length
            && variantsOf(variant.id).every(v => archivedAt(v.data) || canRetire(v, seen));
        verdicts.set(variant.id, retires);
        return retires;
    };
    const retiring = [];
    const staying = [];
    const collect = variant => {
        retiring.push(variant);
        variantsOf(variant.id).filter(v => !archivedAt(v.data) && !retiring.some(r => r.id === v.id)).forEach(collect);
    };
    for (const variant of variantsOf(id).filter(v => !archivedAt(v.data))) {
        if (canRetire(variant, new Set([id]))) {
            collect(variant);
        } else {
            staying.push(variant);
        }
    }
    return { retiring, staying };
}

/**
 * Archives `record` (or, with `archived: false`, unarchives it). A block's
 * variants that nothing active uses go along unless `variants` is false; the
 * plan's `retiring` lists them either way, so the app can offer the other choice.
 */
export function planArchive(store, record, { archived = true, variants = true } = {}) {
    requireReadable(record, archived ? 'archived' : 'unarchived');
    const name = named(record);
    if (!archived) {
        const changes = archivedAt(record.data) ? [archivedChange(record, null)] : [];
        return { title: `Unarchive ${name}`, changes, warnings: [], notes: [], retiring: [] };
    }
    if (archivedAt(record.data)) {
        return { title: `Archive ${name}`, changes: [], warnings: [], notes: [`${name} is already archived.`], retiring: [] };
    }
    const at = timestamp();
    const notes = [`Archives ${name}: it is kept, opens read-only, and still renders wherever it is used.`];
    if (record.collection !== BLOCKS) {
        return { title: `Archive ${name}`, changes: [archivedChange(record, at)], warnings: [], notes, retiring: [] };
    }
    const { retiring, staying } = retiringVariants(store, record.id);
    const taken = variants ? retiring : [];
    if (taken.length) {
        notes.push(`Its variants that nothing active uses are archived with it: ${listOf(taken)}.`);
    } else if (retiring.length) {
        notes.push(`Its variants that nothing active uses stay active: ${listOf(retiring)}.`);
    }
    if (staying.length) {
        notes.push(`Variants still in use stay active and keep inheriting from it, with a note: ${listOf(staying)}.`);
    }
    const activePages = new Resolver(store).usedBy(record.id).pages.map(id => store.get(PAGES, id)).filter(p => p && !archivedAt(p.data));
    if (activePages.length) {
        notes.push(`Active pages that use it render it as before, with a note: ${listOf(activePages)}.`);
    }
    return {
        title: `Archive ${name}${taken.length ? ' and its unused variants' : ''}`,
        changes: [archivedChange(record, at), ...taken.map(variant => archivedChange(variant, at))],
        warnings: [],
        notes,
        retiring: retiring.map(v => v.id),
    };
}

/**
 * Active blocks that nothing active uses, the Retire tool's list: no active
 * page uses one, and each of its variants is archived or on the list too.
 * Each is {id, title, type, users: [{collection, id, title}]}, `users` being
 * what uses it now (archived files, or variants on the list); none means unused.
 */
export function retireCandidates(store) {
    const resolver = new Resolver(store);
    const blocks = store.list(BLOCKS).filter(b => !b.error);
    const verdicts = new Map();
    const usersOf = id => {
        const { pages, blocks: variants } = resolver.usedBy(id);
        return [...pages.map(p => store.get(PAGES, p)), ...variants.map(v => store.get(BLOCKS, v)), ...unreadableUsers(store, id)].filter(Boolean);
    };
    const retires = (block, seen = new Set()) => {
        if (verdicts.has(block.id)) {
            return verdicts.get(block.id);
        }
        if (archivedAt(block.data) || seen.has(block.id)) {
            return false;
        }
        seen.add(block.id);
        const verdict = usersOf(block.id).every(user => archivedAt(user.data)
            || (user.collection === BLOCKS && retires(user, seen)));
        verdicts.set(block.id, verdict);
        return verdict;
    };
    const typeOf = id => {
        try {
            return resolver.block(id).type ?? null;
        } catch {
            return store.get(BLOCKS, id)?.data?.type ?? null;
        }
    };
    return blocks.filter(block => retires(block)).map(block => ({
        id: block.id,
        title: nameOf(block),
        type: typeOf(block.id),
        users: usersOf(block.id).map(user => ({ collection: user.collection, id: user.id, title: nameOf(user), archived: !!archivedAt(user.data) })),
    }));
}

/** Archives several records at once, each alone: a block's variants go only when they are listed too. */
export function planArchiveMany(store, records) {
    if (!Array.isArray(records) || !records.length) {
        throw new AppError('choose the files to archive');
    }
    const at = timestamp();
    const chosen = [...new Map(records.map(r => [`${r.collection}/${r.id}`, r])).values()];
    const active = chosen.map(r => store.require(r.collection, String(r.id))).filter(record => {
        requireReadable(record, 'archived');
        return !archivedAt(record.data);
    });
    const plural = active.length === 1 ? 'file' : 'files';
    return {
        title: `Archive ${active.length} ${plural}`,
        changes: active.map(record => archivedChange(record, at)),
        warnings: [],
        notes: [
            `Archives ${listOf(active)}: each is kept, opens read-only, and still renders wherever it is used.`,
            ...(active.length < chosen.length ? [`${chosen.length - active.length} of those chosen are archived already.`] : []),
        ],
    };
}

/** The page's source with every entry that uses `fromId` using `toId` instead, references refreshed. */
function pageWithBlockReplaced(store, page, fromId, toId, warnings) {
    const sections = structuredClone(page.data.sections);
    const replacements = [];
    sections.forEach((section, si) => (Array.isArray(section?.blocks) ? section.blocks : []).forEach((entry, ei) => {
        if (isMapping(entry) && parseLink(entry.use) === fromId) {
            section.blocks[ei] = { ...entry, use: toLink(toId) };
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

/** The ids of `id`'s `use` chain, `id` first. */
function chainIds(store, id) {
    const ids = [];
    for (let at = id; at && !ids.includes(at); at = parseLink(store.get(BLOCKS, at)?.data?.use)) {
        ids.push(at);
    }
    return ids;
}

function requireReplacement(store, block, replacement) {
    requireReadable(block, 'replaced');
    if (!replacement) {
        throw new AppError('choose the block to replace it with');
    }
    requireReadable(replacement, 'used as the replacement');
    if (replacement.id === block.id) {
        throw new AppError('a block cannot replace itself');
    }
    if (archivedAt(replacement.data)) {
        throw new AppError(`${named(replacement)} is archived; replace it with an active block`);
    }
    requireResolvable(store, block.id, 'Replacing a block');
    requireResolvable(store, replacement.id, 'Replacing a block');
    const resolver = new Resolver(store);
    const [from, to] = [resolver.block(block.id).type, resolver.block(replacement.id).type];
    if (from !== to) {
        throw new AppError(`${named(replacement)} is a ${to} block and ${named(block)} a ${from} one; a block can only be replaced with one of its type`);
    }
}

/**
 * Points the active page entries and variants that use `block` at
 * `replacement` instead, keeping their own overrides; `block` itself is left
 * as it is, for archiving or deleting afterwards. Archived pages and variants
 * keep using it, and so do the variants that `replacement` itself is built on,
 * which would otherwise use themselves.
 */
export function planReplaceBlock(store, block, replacement) {
    requireReplacement(store, block, replacement);
    const { pages, blocks } = new Resolver(store).usedBy(block.id);
    const isActive = record => record && !record.error && !archivedAt(record.data);
    const pageRecords = pages.map(id => store.get(PAGES, id));
    const variantRecords = blocks.map(id => store.get(BLOCKS, id));
    const underReplacement = new Set(chainIds(store, replacement.id));
    const pagesToChange = pageRecords.filter(isActive);
    const variantsToChange = variantRecords.filter(v => isActive(v) && !underReplacement.has(v.id));
    const kept = [
        ...pageRecords.filter(p => p && !isActive(p)),
        ...variantRecords.filter(v => v && !isActive(v)),
    ];
    const builtOn = variantRecords.filter(v => isActive(v) && underReplacement.has(v.id) && v.id !== replacement.id);
    const inheritsFromBlock = chainIds(store, replacement.id).includes(block.id);
    if (!pagesToChange.length && !variantsToChange.length) {
        const usedOnlyByReplacement = variantRecords.some(v => isActive(v) && underReplacement.has(v.id));
        throw new AppError(usedOnlyByReplacement
            ? `only ${named(replacement)}, or what it is built on, uses ${named(block)} among active files, so nothing would change`
            : `nothing active uses ${named(block)}, so there is nothing to point at ${named(replacement)}`);
    }

    const warnings = [];
    let entries = 0;
    const pageChanges = pagesToChange.map(page => {
        const replaced = pageWithBlockReplaced(store, page, block.id, replacement.id, warnings);
        entries += replaced.entries;
        return updateChange(page, replaced.yaml);
    });
    const variantChanges = variantsToChange.map(variant => updateChange(variant, replaceTopLevelKey(variant.yaml, 'use', toLink(replacement.id))));

    const [from, to] = [named(block), named(replacement)];
    const moved = [entries && `${entries} page ${entries === 1 ? 'entry' : 'entries'}`, variantsToChange.length && `${variantsToChange.length} variant${variantsToChange.length === 1 ? '' : 's'}`].filter(Boolean);
    const notes = [
        `Points ${moved.join(' and ')} that used ${from} at ${to}. Their own overrides are kept; what they do not override now comes from ${to}.`,
        ...(kept.length ? [`Archived files keep using ${from}: ${listOf(kept)}.`] : []),
        ...(builtOn.length ? [`${to} is built on ${listOf(builtOn)}, which keep using ${from}.`] : []),
        ...(inheritsFromBlock ? [`${to} inherits from ${from}, which stays its base.`] : []),
    ];
    return {
        title: `Replace ${from} with ${to}`,
        changes: [...pageChanges, ...variantChanges],
        warnings,
        notes,
    };
}

const trashNote = store => (store.trash
    ? 'The deleted file goes to the trash, where Tools › Trash can restore it.'
    : 'The trash is off (general.trash in config.yaml), so the file is deleted for good.');

/**
 * Deletes `record`. A block that pages or variants use is pushed into them
 * first, as Push into uses does, so they render as before and link to nothing missing.
 */
export function planDelete(store, record) {
    const name = named(record);
    const remarks = record.data?.remarks;
    const remarksNote = remarks === undefined ? [] : [`Its remarks are deleted with it: “${remarks}”`];
    const plainDelete = (notes, warnings = []) => ({
        title: `Delete ${name}`,
        changes: [deleteChange(record)],
        warnings,
        notes: [...notes, ...remarksNote, trashNote(store)],
    });
    if (record.collection === PAGES) {
        return plainDelete([`Deletes the page ${name}; the blocks it uses are kept.`]);
    }
    const { pages, blocks } = new Resolver(store).usedBy(record.id);
    const users = [...pages.map(id => store.get(PAGES, id)), ...blocks.map(id => store.get(BLOCKS, id))];
    const unreadable = unreadableUsers(store, record.id);
    const unreadableWarnings = unreadable.length
        ? [`${listOf(unreadable)} cannot be read but ${unreadable.length === 1 ? 'links' : 'link'} ${name}, and will link to a missing block.`]
        : [];
    if (users.length && !record.error && resolves(store, record.id)) {
        const pushed = planPushBlock(store, record);
        return {
            ...pushed,
            title: `Delete ${name}`,
            warnings: [...pushed.warnings, ...unreadableWarnings],
            notes: [`${name} is used, so deleting it moves what it holds into what uses it first, which then renders as before.`, ...pushed.notes, trashNote(store)],
        };
    }
    if (users.length) {
        const why = record.error ? 'cannot be read' : 'does not resolve from the database';
        return plainDelete([`Deletes ${name}.`], [
            `${name} ${why}, so what it holds cannot be moved into what uses it: ${listOf(users)} will link to a missing block.`,
            ...unreadableWarnings,
        ]);
    }
    return plainDelete([unreadable.length ? `Deletes ${name}.` : `Nothing uses ${name}.`], unreadableWarnings);
}

/** Marks each change to an archived file, so the review can say so. */
export function markArchived(store, plan) {
    return {
        ...plan,
        changes: plan.changes.map(change => {
            const record = change.op === 'create' ? null : store.get(change.collection, change.id);
            return record && archivedAt(record.data) ? { ...change, archived: true } : change;
        }),
    };
}
