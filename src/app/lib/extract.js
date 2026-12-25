// Making a block from a page entry: an entry that overrides the block it
// uses, or a block written in the page, becomes a block of its own, and the
// entry then uses it. The page renders as before.
//
// An entry that uses variant V of base B becomes, by default, another variant
// of B next to V: it takes V's own fields along with the entry's overrides,
// and those copies no longer follow V. As a variant of V instead, it keeps
// only the overrides. An entry that uses a base block becomes a variant of it.
import { createChange, updateChange } from './changes.js';
import { AppError } from './errors.js';
import { parseLink, toLink } from './links.js';
import { replaceTopLevelKey, withReferences } from './port.js';
import { dumpYaml, nameOf, parseYaml } from './record.js';
import { BLOCKS, sameData, typeOfNew } from './resolve.js';
import { replaceEntryLines } from './section-lines.js';

export const PLACEMENTS = { sibling: 'sibling', variant: 'variant' };
// Keys of an entry that belong to the entry itself, not to the block it renders.
const ENTRY_KEYS = ['use', 'remarks'];

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether a page entry holds a block worth making: one written in the page, or overrides of the one it uses. */
export function isExtractable(entry) {
    return isMapping(entry) && !('raw' in entry) && Object.keys(entry).some(key => !ENTRY_KEYS.includes(key));
}

function overridesOf(entry) {
    return Object.fromEntries(Object.entries(entry).filter(([key]) => !ENTRY_KEYS.includes(key)));
}

/** What a block written over `own` with `overrides` holds: meta by field, everything else by key. */
function overlaid(own, overrides) {
    const merged = { ...own, ...overrides };
    if (isMapping(own.meta) || isMapping(overrides.meta)) {
        merged.meta = { ...(own.meta ?? {}), ...(overrides.meta ?? {}) };
    }
    return merged;
}

/** The fields of `own` that `overrides` leaves as they are, e.g. ["meta.Position", "content"]. */
function untouchedFields(own, overrides) {
    return Object.keys(own).filter(key => key !== 'title').flatMap(key => {
        if (key === 'meta' && isMapping(own.meta)) {
            return Object.keys(own.meta).filter(field => !Object.hasOwn(overrides.meta ?? {}, field)).map(field => `meta.${field}`);
        }
        return Object.hasOwn(overrides, key) ? [] : [key];
    });
}

/** Written as people read a block: its name and base first, its fields, then its content. */
function inReadingOrder({ title, use, meta, content, ...rest }) {
    return {
        title,
        ...(use === undefined ? {} : { use }),
        ...rest,
        ...(meta === undefined ? {} : { meta }),
        ...(content === undefined ? {} : { content }),
    };
}

/**
 * The new block's data, and the fields it copies from the block the entry
 * uses. `used` is that block's record, or null for a block written in the page.
 */
export function extractedBlock(entry, used, { title, placement = PLACEMENTS.sibling }) {
    const overrides = overridesOf(entry);
    if (!used) {
        return { data: inReadingOrder({ ...overrides, title }), copied: [] };
    }
    const usedLink = toLink(used.id);
    const { use: baseLink, remarks: _notes, ...own } = used.data;
    if (placement === PLACEMENTS.variant || baseLink === undefined) {
        return { data: inReadingOrder({ ...overrides, title, use: usedLink }), copied: [] };
    }
    return {
        data: inReadingOrder({ ...overlaid(own, overrides), title, use: baseLink }),
        copied: untouchedFields(own, overrides),
    };
}

function entryAt(pageData, sectionIndex, entryIndex) {
    const entries = pageData.sections?.[sectionIndex]?.blocks;
    if (!Number.isInteger(sectionIndex) || !Number.isInteger(entryIndex) || !Array.isArray(entries) || !(entryIndex in entries)) {
        throw new AppError(`the page has no entry ${entryIndex + 1} in section ${sectionIndex + 1}`);
    }
    return entries[entryIndex];
}

/**
 * The page's source with one entry replaced. Only that entry's lines change
 * when they can be found, and when the result reads back as `sections`;
 * otherwise `sections` is rewritten whole.
 */
function withEntryReplaced(source, section, entryIndex, replacement, sections) {
    const lines = dumpYaml([replacement]).replace(/\s+$/, '').split('\n');
    const spliced = replaceEntryLines(source, section, entryIndex, lines);
    try {
        if (spliced !== null && sameData(parseYaml(spliced).sections, sections)) {
            return spliced;
        }
    } catch {
        // Falls back to rewriting `sections`.
    }
    return replaceTopLevelKey(source, 'sections', sections);
}

function usedBlock(store, entry) {
    if (entry.use === undefined) {
        return null;
    }
    const id = parseLink(entry.use);
    const record = id ? store.get(BLOCKS, id) : null;
    if (!record) {
        throw new AppError(`the entry uses ${JSON.stringify(entry.use)}, which is not a block in the database`);
    }
    if (record.error) {
        throw new AppError(`block "${id}" cannot be read: ${record.error}`);
    }
    return record;
}

/** A name for the new block: the entry's own, else the block it uses or its type, with the page's name. */
export function suggestedTitle(entry, used, page) {
    const name = entry.title ?? entry.meta?.FormalName ?? (used ? nameOf(used) : entry.type ?? 'Block');
    return `${name} (${nameOf(page)})`;
}

/**
 * A change set that makes a block from entry `entry` of section `section` of
 * page record `page`: the new block, and the page using it. A page with
 * `references` gets them refreshed, so its copies include the new block.
 */
export function planExtractBlock(store, page, { section, entry: entryIndex, title, placement }) {
    if (page.error) {
        throw new AppError(`page "${page.id}" cannot be read: ${page.error}`);
    }
    if (placement !== undefined && !Object.hasOwn(PLACEMENTS, placement)) {
        throw new AppError(`"placement" must be one of: ${Object.keys(PLACEMENTS).join(', ')}`);
    }
    const entry = entryAt(page.data, section, entryIndex);
    if (!isExtractable(entry)) {
        throw new AppError('this entry has nothing of its own to make a block from: it only uses a block, or is Markdown');
    }
    const used = usedBlock(store, entry);
    const name = String(title ?? '').trim() || suggestedTitle(entry, used, page);
    const { data, copied } = extractedBlock(entry, used, { title: name, placement });
    const created = createChange(store, BLOCKS, dumpYaml(data), { idHint: name, fallback: typeOfNew(store, BLOCKS, data) });

    const replacement = { use: toLink(created.id), ...(entry.remarks === undefined ? {} : { remarks: entry.remarks }) };
    const sections = structuredClone(page.data.sections);
    sections[section].blocks[entryIndex] = replacement;
    let yaml = withEntryReplaced(page.yaml, section, entryIndex, replacement, sections);
    const warnings = [];
    if (page.data.references !== undefined) {
        const refreshed = withReferences(store, { ...page.data, sections }, { collection: BLOCKS, id: created.id, data });
        yaml = replaceTopLevelKey(yaml, 'references', refreshed.data.references);
        warnings.push(...refreshed.warnings);
    }
    const notes = copied.length
        ? [`Copied from “${nameOf(used)}”, and no longer following it: ${copied.join(', ')}.`]
        : [];
    return {
        title: `Make a block from an entry of ${nameOf(page)}`,
        changes: [created, updateChange(page, yaml)],
        warnings,
        notes,
    };
}
