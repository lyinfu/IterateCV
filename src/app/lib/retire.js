// Retiring records: archiving and deleting, each planned as a change set.
//
// Archiving a block can take along its variants that nothing active uses;
// variants still in use stay active and keep inheriting from it. Deleting a
// block that something uses pushes it into what uses it first, so nothing is
// left with a broken link.
import { deleteChange, updateChange } from './changes.js';
import { AppError } from './errors.js';
import { planPushBlock } from './push.js';
import { archivedAt, nameOf, timestamp, withArchived } from './record.js';
import { BLOCKS, PAGES, Resolver } from './resolve.js';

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
 * Deletes `record`. A block that pages or variants use is pushed into them
 * first, as Push into uses does, so they render as before and link to nothing missing.
 */
export function planDelete(store, record) {
    const name = named(record);
    const remarks = record.data?.remarks;
    const remarksNote = remarks === undefined ? [] : [`Its remarks are deleted with it: “${remarks}”`];
    if (record.collection === BLOCKS && !record.error) {
        const { pages, blocks } = new Resolver(store).usedBy(record.id);
        if (pages.length || blocks.length) {
            const pushed = planPushBlock(store, record);
            return {
                ...pushed,
                title: `Delete ${name}`,
                notes: [`${name} is used, so deleting it moves what it holds into what uses it first, which then renders as before.`, ...pushed.notes],
            };
        }
    }
    return {
        title: `Delete ${name}`,
        changes: [deleteChange(record)],
        warnings: [],
        notes: [record.collection === PAGES ? `Deletes the page ${name}; the blocks it uses are kept.` : `Nothing uses ${name}.`, ...remarksNote],
    };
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
