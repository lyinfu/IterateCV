// Section sorting. `options.icv.sort` is a name or a rule, looked up as
// options are (see ./options.js), so a page's applies to its sections, and the
// page type's default to both (a CV's is date):
//
//   sort: date                      # built in: newest first by start, else date (also: true)
//   sort: oldest                    # built in: oldest first
//   sort: false                     # as written (also: none, or empty)
//   sort: -EndDate                  # one field; "-" is descending
//   sort: [-EndDate, FormalName]    # several: the next one breaks ties
//   sort:
//     - by: [EndDate, EventDate]    # the first of these fields that has a value
//       order: desc                 # asc (default) or desc
//       missing: first              # where blocks without a value go: last (default) or first
//
// A rule names the block's `fields`; the built-in sorts name roles instead
// (see ./roles.js), so they work whatever each type calls its dates. Values
// that look like dates (2020, 2020-03, 2020-03-01) compare as dates, numbers
// as numbers, and other text in the page language's order, with numbers
// inside text in numeric order. Ascending, dates come before numbers, and
// numbers before text. Blocks that tie keep the written order. An ongoing job
// has no end date, so "latest end first" is {by: EndDate, order: desc, missing: first}.
import { parseDate } from './filters.js';
import { rolesLookup } from './roles.js';

/** The built-in names, as parsed keys: by roles rather than fields. */
export const NAMED_SORTS = {
    date: [{ roles: ['start', 'date'], desc: true, missingFirst: false }],
    oldest: [{ roles: ['start', 'date'], desc: false, missingFirst: false }],
    none: null,
};

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const RULE_KEYS = ['by', 'order', 'missing'];

/** One key of a rule: "-Field", "Field" or {by, order, missing}. Throws on anything else. */
function parseKey(key) {
    if (typeof key === 'string') {
        const desc = key.startsWith('-');
        const field = desc ? key.slice(1).trim() : key.trim();
        if (!field) {
            throw new Error(`"${key}" names no field`);
        }
        return { by: [field], desc, missingFirst: false };
    }
    if (!isMapping(key)) {
        throw new Error(`${JSON.stringify(key)} is not a field name or {by, order, missing}`);
    }
    const unknown = Object.keys(key).filter(k => !RULE_KEYS.includes(k));
    if (unknown.length) {
        throw new Error(`unknown key "${unknown[0]}" (use by, order, missing)`);
    }
    const by = Array.isArray(key.by) ? key.by : [key.by];
    if (!by.length || !by.every(f => typeof f === 'string' && f.trim())) {
        throw new Error('"by" must be a field name or a list of them');
    }
    if (key.order !== undefined && !['asc', 'desc'].includes(key.order)) {
        throw new Error(`order "${key.order}" is not asc or desc`);
    }
    if (key.missing !== undefined && !['first', 'last'].includes(key.missing)) {
        throw new Error(`missing "${key.missing}" is not first or last`);
    }
    return { by: by.map(f => f.trim()), desc: key.order === 'desc', missingFirst: key.missing === 'first' };
}

/**
 * `options.icv.sort` as a list of keys, or null for the written order.
 * True is `date`; false, empty and missing are `none`. Throws with a message on a bad rule.
 */
export function parseSort(sort) {
    if (sort === undefined || sort === null || sort === false) {
        return null;
    }
    if (sort === true) {
        sort = 'date';
    }
    if (typeof sort === 'string' && Object.hasOwn(NAMED_SORTS, sort)) {
        return NAMED_SORTS[sort];
    }
    const keys = Array.isArray(sort) ? sort : [sort];
    if (!keys.length) {
        throw new Error('an empty list');
    }
    return keys.map(parseKey);
}

const DATE = 0;
const NUMBER = 1;
const TEXT = 2;

/** A value as something comparable: {rank, value}, or null when it is missing. */
function sortValue(raw) {
    if (Array.isArray(raw)) {
        raw = raw.find(v => v !== null && v !== undefined && v !== '');
    }
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'object') {
        return null;
    }
    const d = parseDate(raw);
    if (d) {
        return { rank: DATE, value: d.year * 10000 + (d.month ?? 0) * 100 + (d.day ?? 0) };
    }
    if (typeof raw === 'number' || /^\s*-?\d+(\.\d+)?\s*$/.test(String(raw))) {
        return { rank: NUMBER, value: Number(raw) };
    }
    return { rank: TEXT, value: String(raw) };
}

/** The fields a key reads in `block`, in order: those it names, or those that play its roles. */
function keyFields(key, block, rolesOf) {
    if (!key.roles) {
        return key.by;
    }
    const roles = rolesOf(block.type);
    return key.roles.map(role => roles[role]).filter(Boolean);
}

/**
 * Sorts a section's resolved entries by `keys`, with `rolesOf(typeId)` giving
 * each type's field roles. Entries that are not blocks have no values. Stable.
 */
export function sortEntries(entries, keys, lang = 'en', rolesOf = rolesLookup([])) {
    if (!keys) {
        return entries;
    }
    let collator;
    try {
        collator = new Intl.Collator(lang, { numeric: true });
    } catch {
        collator = new Intl.Collator('en', { numeric: true });
    }
    const rows = entries.map(entry => {
        const block = entry.kind === 'block' ? entry.block : null;
        const fields = block?.fields ?? {};
        return {
            entry,
            values: keys.map(k => {
                for (const field of block ? keyFields(k, block, rolesOf) : []) {
                    const v = sortValue(fields[field]);
                    if (v) {
                        return v;
                    }
                }
                return null;
            }),
        };
    });
    rows.sort((a, b) => {
        for (let i = 0; i < keys.length; i++) {
            const x = a.values[i];
            const y = b.values[i];
            if (!x || !y) {
                if (x || y) {
                    // Missing values go first or last whatever the order.
                    return (x ? 1 : -1) * (keys[i].missingFirst ? 1 : -1);
                }
                continue;
            }
            let c = x.rank - y.rank;
            if (!c) {
                c = x.rank === TEXT ? collator.compare(x.value, y.value) : x.value - y.value;
            }
            if (c) {
                return keys[i].desc ? -c : c;
            }
        }
        return 0;
    });
    return rows.map(r => r.entry);
}
