// The trash: records deleted while `general.trash` is on, kept under
// TRASH_DIR until they are restored or the trash is emptied.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, NotFoundError } from './errors.js';
import { isSafeName } from './ids.js';
import { EXT, idFromFile, isRecordFile, nameOf, parseYaml, splitFrontmatter } from './record.js';

/** "2026-12-29T14-24-10.127Z" back to "2026-12-29T14:24:10.127Z". */
const timeOf = stamp => stamp.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3');

async function folders(dir) {
    try {
        return (await fsp.readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory() && isSafeName(e.name)).map(e => e.name);
    } catch (e) {
        if (e.code === 'ENOENT') {
            return [];
        }
        throw e;
    }
}

function titleOf(text, id) {
    try {
        return nameOf({ id, data: parseYaml(splitFrontmatter(text).yaml) });
    } catch {
        return id;
    }
}

/** Every trashed record, newest first: {key, collection, id, title, deleted}; `key` names it for restoring and purging. */
export async function listTrash(store) {
    const items = [];
    for (const collection of await folders(store.trashDir)) {
        for (const stamp of await folders(path.join(store.trashDir, collection))) {
            const dir = path.join(store.trashDir, collection, stamp);
            for (const name of (await fsp.readdir(dir)).filter(isRecordFile)) {
                const id = idFromFile(name);
                const text = await fsp.readFile(path.join(dir, name), 'utf8');
                items.push({ key: `${collection}/${stamp}/${id}`, collection, id, title: titleOf(text, id), deleted: timeOf(stamp) });
            }
        }
    }
    return items.sort((a, b) => b.deleted.localeCompare(a.deleted) || a.id.localeCompare(b.id));
}

/** The trashed file a key names, only ever inside the trash. */
function trashedFile(store, key) {
    const parts = String(key ?? '').split('/');
    if (parts.length !== 3 || !parts.every(isSafeName)) {
        throw new AppError(`not a trashed record: ${key}`);
    }
    const [collection, stamp, id] = parts;
    return { collection, stamp, id, file: path.join(store.trashDir, collection, stamp, id + EXT) };
}

async function removeEmptyFolders(store, collection, stamp) {
    for (const dir of [path.join(store.trashDir, collection, stamp), path.join(store.trashDir, collection), store.trashDir]) {
        await fsp.rmdir(dir).catch(() => {});
    }
}

/** Moves a trashed record back into its collection, under its own id. */
export async function restoreFromTrash(store, key) {
    const { collection, stamp, id, file } = trashedFile(store, key);
    await fsp.access(file).catch(() => { throw new NotFoundError(`${key} is not in the trash`); });
    const record = await store.restore(collection, id, file);
    await removeEmptyFolders(store, collection, stamp);
    return record;
}

/** Deletes trashed records for good: those named by `keys`, or with none, the whole trash. */
export async function purgeTrash(store, keys = null) {
    if (!keys) {
        await fsp.rm(store.trashDir, { recursive: true, force: true });
        return;
    }
    for (const key of keys) {
        const { collection, stamp, file } = trashedFile(store, key);
        await fsp.rm(file, { force: true });
        await removeEmptyFolders(store, collection, stamp);
    }
}
