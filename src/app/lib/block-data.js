// Block data as written: what a block, or a page entry, holds of its own, and
// what one written over another holds, by the rules `use` resolves with (see
// resolve.js): `fields` one by one, every other key whole. An empty
// `content` or `type` sets nothing: the one below shows through.

// Keys of an entry or record that belong to it, not to the block it renders.
export const ENTRY_KEYS = ['use', 'remarks', 'metadata'];

export const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Keys that `use` inherits when they are empty (`content:`), where any other key is overridden to empty.
export const INHERITED_WHEN_EMPTY = ['type', 'content'];
const isEmpty = v => v === undefined || v === null;

/** Whether `data` sets `key` for the block it renders: an empty `content` or `type` does not. */
export function sets(data, key) {
    return Object.hasOwn(data, key) && !(INHERITED_WHEN_EMPTY.includes(key) && isEmpty(data[key]));
}

/** What an entry or block sets for the block it renders: everything but `use`, `remarks` and `metadata`. */
export function overridesOf(data) {
    return Object.fromEntries(Object.entries(data).filter(([key]) => !ENTRY_KEYS.includes(key)));
}

/** What a block written over `own` with `overrides` holds. */
export function overlaid(own, overrides) {
    const merged = { ...own, ...overrides };
    for (const key of INHERITED_WHEN_EMPTY) {
        if (!sets(overrides, key) && sets(own, key)) {
            merged[key] = own[key];
        }
    }
    if (isMapping(own.fields) || isMapping(overrides.fields)) {
        merged.fields = { ...(own.fields ?? {}), ...(overrides.fields ?? {}) };
    }
    return merged;
}

/** The fields `own` sets, as people name them: ["lang", "fields.Position", "content"]. */
export function fieldNames(own) {
    return Object.keys(own).flatMap(key => (key === 'fields' && isMapping(own.fields)
        ? Object.keys(own.fields).map(field => `fields.${field}`)
        : [key]));
}

/** The fields of `own` that `overrides` leaves as they are; the title is the block's name, not a field. */
export function untouchedFields(own, overrides) {
    return fieldNames(own).filter(name => {
        const [key, field] = name.split('.');
        return key !== 'title' && (field === undefined ? !sets(overrides, key) : !Object.hasOwn(overrides.fields ?? {}, field));
    });
}

/** Written as people read a block: its name and base first, its fields, then its content, then remarks. */
export function inReadingOrder({ title, use, fields, content, remarks, ...rest }) {
    const present = Object.entries({ title, use }).filter(([, value]) => value !== undefined);
    const last = Object.entries({ fields, content, remarks }).filter(([, value]) => value !== undefined);
    return Object.fromEntries([...present, ...Object.entries(rest), ...last]);
}
