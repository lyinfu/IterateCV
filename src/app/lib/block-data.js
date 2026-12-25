// Block data as written: what a block, or a page entry, holds of its own, and
// what one written over another holds, by the rules `use` resolves with (see
// resolve.js): meta field by field, every other key whole.

// Keys of an entry that belong to the entry itself, not to the block it renders.
export const ENTRY_KEYS = ['use', 'remarks'];

export const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What an entry or block sets for the block it renders: everything but `use` and `remarks`. */
export function overridesOf(data) {
    return Object.fromEntries(Object.entries(data).filter(([key]) => !ENTRY_KEYS.includes(key)));
}

/** What a block written over `own` with `overrides` holds. */
export function overlaid(own, overrides) {
    const merged = { ...own, ...overrides };
    if (isMapping(own.meta) || isMapping(overrides.meta)) {
        merged.meta = { ...(own.meta ?? {}), ...(overrides.meta ?? {}) };
    }
    return merged;
}

/** The fields `own` sets, as people name them: ["lang", "meta.Position", "content"]. */
export function fieldNames(own) {
    return Object.keys(own).flatMap(key => (key === 'meta' && isMapping(own.meta)
        ? Object.keys(own.meta).map(field => `meta.${field}`)
        : [key]));
}

/** The fields of `own` that `overrides` leaves as they are; the title is the block's name, not a field. */
export function untouchedFields(own, overrides) {
    return fieldNames(own).filter(name => {
        const [key, field] = name.split('.');
        return key !== 'title' && (field === undefined ? !Object.hasOwn(overrides, key) : !Object.hasOwn(overrides.meta ?? {}, field));
    });
}

/** Written as people read a block: its name and base first, its fields, then its content, then remarks. */
export function inReadingOrder({ title, use, meta, content, remarks, ...rest }) {
    const present = Object.entries({ title, use }).filter(([, value]) => value !== undefined);
    const last = Object.entries({ meta, content, remarks }).filter(([, value]) => value !== undefined);
    return Object.fromEntries([...present, ...Object.entries(rest), ...last]);
}
