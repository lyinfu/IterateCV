// Change sets: file changes planned together, reviewed in the app, then
// applied as one. Planning never writes. Applying writes only if every file is
// still as it was planned, and in an order that never leaves a broken link:
// new files first, then changed ones, deleted ones last.
//
// A change is one of:
//   {op: 'create', collection, id, title, yaml}
//   {op: 'update', collection, id, title, rev, before, yaml}
//   {op: 'delete', collection, id, title, rev, before}
// `before` and `title` are for the review; applying ignores them.
import { AppError, ConflictError } from './errors.js';
import { generateId, isSafeName } from './ids.js';
import { nameOf, parseYaml } from './record.js';

const APPLY_ORDER = { create: 0, update: 1, delete: 2 };

/** A new record under an id chosen now, so other changes in the set can link to it. */
export function createChange(store, collection, yaml, { idHint, fallback }) {
    const data = parseYaml(yaml);
    const id = generateId(idHint ?? data.title, fallback, candidate => !!store.get(collection, candidate));
    return { op: 'create', collection, id, title: nameOf({ id, data }), yaml };
}

export function updateChange(record, yaml) {
    const { collection, id, rev } = record;
    return { op: 'update', collection, id, title: nameOf(record), rev, before: record.yaml, yaml };
}

export function deleteChange(record) {
    const { collection, id, rev } = record;
    return { op: 'delete', collection, id, title: nameOf(record), rev, before: record.yaml };
}

function checkShape(changes) {
    if (!Array.isArray(changes)) {
        throw new AppError('"changes" must be a list');
    }
    const files = new Set();
    for (const change of changes) {
        if (!Object.hasOwn(APPLY_ORDER, change?.op)) {
            throw new AppError('each change needs an "op": create, update or delete');
        }
        if (!isSafeName(change.collection) || !isSafeName(change.id)) {
            throw new AppError(`invalid file in a change: ${change.collection}/${change.id}`);
        }
        if (change.op !== 'delete' && typeof change.yaml !== 'string') {
            throw new AppError(`${change.collection}/${change.id}: "yaml" must be text`);
        }
        const file = `${change.collection}/${change.id}`;
        if (files.has(file)) {
            throw new AppError(`${file} is changed twice in one change set`);
        }
        files.add(file);
    }
}

function checkUnchangedSincePlanned(store, changes) {
    for (const change of changes) {
        const current = store.get(change.collection, change.id);
        if (change.op === 'create' && current) {
            throw new ConflictError(`${change.collection}/${change.id} was created since the changes were planned`);
        }
        if (change.op !== 'create' && current?.rev !== change.rev) {
            throw new ConflictError(`${change.collection}/${change.id} changed since the changes were planned`);
        }
    }
}

async function applyChange(store, change) {
    const { op, collection, id } = change;
    if (op === 'create') {
        const record = await store.create(collection, { yaml: change.yaml }, { id });
        return { op, collection, id, rev: record.rev };
    }
    if (op === 'update') {
        const record = await store.update(collection, id, { yaml: change.yaml }, { rev: change.rev });
        return { op, collection, id, rev: record.rev };
    }
    await store.remove(collection, id, { rev: change.rev });
    return { op, collection, id, rev: null };
}

/** Applies a change set; returns what was written. Nothing is written when any file changed since planning. */
export async function applyChanges(store, changes) {
    checkShape(changes);
    checkUnchangedSincePlanned(store, changes);
    const ordered = [...changes].sort((a, b) => APPLY_ORDER[a.op] - APPLY_ORDER[b.op]);
    const applied = [];
    for (const change of ordered) {
        try {
            applied.push(await applyChange(store, change));
        } catch (e) {
            if (!applied.length) {
                throw e;
            }
            const done = applied.map(a => `${a.op} ${a.collection}/${a.id}`).join(', ');
            throw new AppError(`${change.collection}/${change.id}: ${e.message}. Already applied: ${done}`, e.status ?? 500);
        }
    }
    return applied;
}
