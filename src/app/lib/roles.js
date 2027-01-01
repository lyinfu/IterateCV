// Field roles: which of a block type's fields the app reads, and for what.
// A type declares them in type.yml, so the app never depends on field names:
//
//   roles:
//     title: name        # the block's name, in lists and labels
//     start: startDate   # when it started; the built-in sorts use start, else date
//     end: endDate       # when it ended; empty while ongoing
//     date: date         # the date of a one-off, such as an award
//
// Shared by the server and the browser.

export const ROLES = ['title', 'start', 'end', 'date'];

/** The roles of a type that declares none, or of a block whose type is unknown. */
export const LEGACY_ROLES = Object.freeze({ title: 'FormalName', start: 'StartDate', end: 'EndDate', date: 'EventDate' });

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** type.yml's `roles`, checked: LEGACY_ROLES when left out. Throws with a message. */
export function parseRoles(roles) {
    if (roles === undefined) {
        return LEGACY_ROLES;
    }
    if (!isMapping(roles)) {
        throw new Error(`"roles" must map roles (${ROLES.join(', ')}) to field names`);
    }
    for (const [role, field] of Object.entries(roles)) {
        if (!ROLES.includes(role)) {
            throw new Error(`"roles": unknown role "${role}" (use ${ROLES.join(', ')})`);
        }
        if (typeof field !== 'string' || !field.trim()) {
            throw new Error(`"roles.${role}" must name a field`);
        }
    }
    return Object.freeze(Object.fromEntries(Object.entries(roles).map(([role, field]) => [role, field.trim()])));
}

/** Each type's roles by its id, from `types` (a Map or a list of {id, roles}); an unknown type has LEGACY_ROLES. */
export function rolesLookup(types) {
    const byId = new Map([...types.values()].map(t => [t.id, t.roles]));
    return typeId => byId.get(typeId) ?? LEGACY_ROLES;
}

/** The value of the field that plays `role` in `block` ({type, fields}), or undefined. */
export function roleValue(block, rolesOf, role) {
    const field = rolesOf(block?.type)[role];
    return field === undefined ? undefined : block?.fields?.[field];
}
