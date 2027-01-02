// Turns block records and page entries into complete blocks.
//
// A block can `use` another block and extend it:
//   - `fields` override the base's one by one; a field set to nothing
//     (`EndDate:`) overrides it to empty
//   - `content` replaces the base's content as a whole
//   - `type` must match the base's, if both set it
//   - any other key (e.g. `lang`, `title`) overrides the base's
//   - `remarks` (notes) and `metadata` (kept by the app) belong to one
//     record: never inherited or rendered
// Chains (variant -> base -> ...) are followed; cycles are errors.
import { AppError } from './errors.js';
import { linkProblem, parseLink, toLink } from './links.js';

export const BLOCKS = 'blocks';
export const PAGES = 'pages';

export class ResolveError extends Error {}

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function mergeBlock(base, own) {
    if (own.fields !== undefined && own.fields !== null && !isMapping(own.fields)) {
        throw new ResolveError('"fields" must be a mapping');
    }
    if (own.content !== undefined && own.content !== null && !Array.isArray(own.content)) {
        throw new ResolveError('"content" must be a list');
    }
    if (base.type && own.type && base.type !== own.type) {
        throw new ResolveError(`type "${own.type}" does not match "${base.type}" of the block it uses`);
    }
    const { use, fields, content, remarks, metadata, ...rest } = own;
    return {
        ...base,
        ...rest,
        type: own.type ?? base.type,
        fields: { ...(base.fields ?? {}), ...(fields ?? {}) },
        content: content ?? base.content ?? [],
    };
}

/** What a page's `settings.references.exclude` leaves out of its `references`: {fields, types}. */
function referenceExclusions(settings) {
    const exclude = settings?.references?.exclude;
    const list = value => (Array.isArray(value) ? value : []);
    return { fields: list(exclude?.fields), types: list(exclude?.types) };
}

/**
 * Whether a page leaves a field of a block type out of its `references`.
 * Entries are a field name (in every type) or "type.field".
 */
export function isExcludedField(settings, type, field) {
    const { fields } = referenceExclusions(settings);
    return fields.includes(field) || fields.includes(`${type}.${field}`);
}

/** Whether a page leaves copies of a block type out of its `references`. */
export function isExcludedType(settings, type) {
    return referenceExclusions(settings).types.includes(type);
}

/**
 * The copy a page's `references` keeps of a resolved block: no bookkeeping,
 * and without the fields the page's settings hide.
 */
export function snapshot(block, settings = undefined) {
    const { id, chain, type, fields, content, ...rest } = block;
    const kept = Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => !isExcludedField(settings, type, k)));
    // Written in the order people read a block: what it is, then its fields, then its content.
    return { type, ...rest, fields: kept, content };
}

function stable(value) {
    if (Array.isArray(value)) {
        return `[${value.map(stable).join(',')}]`;
    }
    if (isMapping(value)) {
        return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(value ?? null);
}

export function sameData(a, b) {
    return stable(a) === stable(b);
}

/** Finds a page's reference entry for a block id, whatever spelling of the link its key uses. */
export function findReference(references, id) {
    if (!isMapping(references)) {
        return undefined;
    }
    for (const [key, value] of Object.entries(references)) {
        if ((parseLink(key) ?? key) === id) {
            return { key, value };
        }
    }
    return undefined;
}

export class Resolver {
    /** `overlay` stands in for one stored record, e.g. an unsaved draft: {collection, id, data}. */
    constructor(store, overlay = null) {
        this.store = store;
        this.overlay = overlay;
        // "collection/id" of every record read, found or not, and "collection/*" for a whole collection: what a render depends on.
        this.reads = new Set();
    }

    record(collection, id) {
        this.reads.add(`${collection}/${id}`);
        return this.#lookUp(collection, id);
    }

    #lookUp(collection, id) {
        if (this.overlay && this.overlay.collection === collection && this.overlay.id === id) {
            return { collection, id, data: this.overlay.data, error: null };
        }
        return this.store.get(collection, id);
    }

    /** Every stored record of a collection, the overlay in place of its own, all of them dependencies. */
    list(collection) {
        this.reads.add(`${collection}/*`);
        return this.store.list(collection).map(r => this.#lookUp(collection, r.id));
    }

    /** Resolves a stored block by id, following `use`. Throws ResolveError. */
    block(id, seen = []) {
        if (seen.includes(id)) {
            throw new ResolveError(`"use" goes in a circle: ${[...seen, id].join(' -> ')}`);
        }
        const record = this.record(BLOCKS, id);
        if (!record) {
            const error = new ResolveError(`block "${id}" not found`);
            error.missing = id;
            throw error;
        }
        if (record.error) {
            throw new ResolveError(`block "${id}" cannot be read: ${record.error}`);
        }
        const data = record.data;
        let base = { fields: {}, content: [], chain: [] };
        if (data.use !== undefined) {
            const baseId = parseLink(data.use);
            if (!baseId) {
                throw new ResolveError(`block "${id}": ${linkProblem(data.use)}`);
            }
            try {
                base = this.block(baseId, [...seen, id]);
            } catch (e) {
                if (e.missing === baseId) {
                    e.message = `block "${id}" uses "${baseId}", which is not found`;
                }
                throw e;
            }
        }
        let merged;
        try {
            merged = mergeBlock(base, data);
        } catch (e) {
            throw new ResolveError(`block "${id}": ${e.message}`);
        }
        return { ...merged, id, chain: [id, ...base.chain] };
    }

    /**
     * Resolves one entry of a page section:
     *   {raw: "markdown"}                      rendered as is
     *   {use: "[[id.icv]]", fields?, content?}   a stored block, with overrides
     *   {type, fields?, content?}                  a block written in the page
     * When a used block is not in the database, the page's `references` copy
     * is used instead, with a warning.
     */
    entry(entry, page, warnings) {
        if (!isMapping(entry)) {
            throw new ResolveError('a section entry must be a mapping with "use", "type" or "raw"');
        }
        if ('raw' in entry) {
            if (Object.keys(entry).length > 1) {
                throw new ResolveError('"raw" cannot be combined with other keys');
            }
            return { kind: 'raw', markdown: String(entry.raw ?? '') };
        }
        let base = { fields: {}, content: [], chain: [] };
        let id = null;
        if (entry.use !== undefined) {
            id = parseLink(entry.use);
            if (!id) {
                throw new ResolveError(linkProblem(entry.use));
            }
            const reference = findReference(page.references, id);
            try {
                base = this.block(id);
                if (reference && !sameData(snapshot(base, page.settings), reference.value)) {
                    warnings.push(`the reference copy of "${id}" is out of date; refresh references to update it`);
                }
            } catch (e) {
                if (!e.missing || !reference) {
                    throw e;
                }
                if (!isMapping(reference.value)) {
                    throw new ResolveError(`the reference copy of "${id}" must be a mapping`);
                }
                warnings.push(`${e.message}; using the page's reference copy of "${id}"`);
                const { remarks, metadata, ...copy } = reference.value;
                base = { ...copy, chain: [] };
            }
        }
        const block = mergeBlock(base, entry);
        if (!block.type) {
            throw new ResolveError('a block needs a "type", or "use" of a block that has one');
        }
        return { kind: 'block', block: { ...block, id, chain: base.chain } };
    }

    /** All block ids a page uses, in order, without duplicates. */
    static usedIds(pageData) {
        const ids = [];
        for (const section of Array.isArray(pageData?.sections) ? pageData.sections : []) {
            for (const entry of Array.isArray(section?.blocks) ? section.blocks : []) {
                const id = isMapping(entry) ? parseLink(entry.use) : null;
                if (id && !ids.includes(id)) {
                    ids.push(id);
                }
            }
        }
        return ids;
    }

    /** Ids of records that reference `id`: pages that use it and blocks built on it. */
    usedBy(id) {
        const pages = this.store.list(PAGES)
            .filter(p => Resolver.usedIds(p.data).includes(id))
            .map(p => p.id);
        const blocks = this.store.list(BLOCKS)
            .filter(b => parseLink(b.data?.use) === id)
            .map(b => b.id);
        return { pages, blocks };
    }

    /**
     * The family of block `id`: the base at the top of its `use` chain, then
     * every variant below it, depth first, as [{id, depth}]. Follows the
     * overlay, so a draft that changes its `use` moves to its new family.
     * Only the members are dependencies, though every block is looked at:
     * a block that joins the family names a member in its `use`.
     */
    family(id) {
        const baseOf = blockId => parseLink(this.record(BLOCKS, blockId)?.data?.use);
        const ancestors = [id];
        for (let base = baseOf(id); base && this.record(BLOCKS, base) && !ancestors.includes(base); base = baseOf(base)) {
            ancestors.push(base);
        }
        const baseById = new Map(this.store.list(BLOCKS).map(b => [b.id, parseLink(this.#lookUp(BLOCKS, b.id)?.data?.use)]));
        const members = [];
        const addWithVariants = (blockId, depth) => {
            if (members.some(m => m.id === blockId)) {
                return;
            }
            this.record(BLOCKS, blockId);
            members.push({ id: blockId, depth });
            for (const [variant, base] of baseById) {
                if (base === blockId) {
                    addWithVariants(variant, depth + 1);
                }
            }
        };
        addWithVariants(ancestors.at(-1), 0);
        return members;
    }
}

/**
 * Throws when block `id` does not resolve from the database alone, e.g. when a
 * base in its chain is missing. A page may still render it from a reference
 * copy, but moving its fields elsewhere would not carry that copy along.
 */
/** Records that cannot be read but whose text links `id`, so they probably use it: usedBy cannot see into them. */
export function unreadableUsers(store, id) {
    return [...store.list(PAGES), ...store.list(BLOCKS)].filter(record => record.error && record.id !== id
        && (record.yaml.match(/\[\[[^\]]*\]\]/g) ?? []).some(link => parseLink(link) === id));
}

/** Whether block `id` resolves from the database, its whole `use` chain included. */
export function resolves(store, id) {
    try {
        new Resolver(store).block(id);
        return true;
    } catch {
        return false;
    }
}

export function requireResolvable(store, id, doing) {
    try {
        new Resolver(store).block(id);
    } catch (e) {
        throw new AppError(`${doing} needs "${id}" to resolve from the database, and it does not: ${e.message}`);
    }
}

/**
 * The type of a record about to be created, to name its id after when its
 * title gives no slug: its own `type`, or for a block that `use`s another,
 * the type it inherits. Undefined when there is none.
 */
export function typeOfNew(store, collection, data) {
    if (!isMapping(data)) {
        return undefined;
    }
    if (typeof data.type === 'string' && data.type) {
        return data.type;
    }
    const baseId = collection === BLOCKS ? parseLink(data.use) : null;
    if (baseId) {
        try {
            return new Resolver(store).block(baseId).type ?? undefined;
        } catch {
            return undefined;
        }
    }
    return undefined;
}

export { toLink };
