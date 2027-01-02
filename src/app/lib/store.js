// The database: `<root>/data/<collection>/<id>.icv.md`, one record per file.
// Everything is held in memory and kept current by a file watcher, so edits
// made in Obsidian or a text editor show up without a restart.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    DEFAULT_BODY, dumpYaml, fileFromId, idFromFile, isRecordFile, joinRecordText, parseRecordText, parseYaml,
    splitFrontmatter, withNewMetadata,
} from './record.js';
import { generateId, isSafeName, randomSuffix } from './ids.js';
import { AppError, ConflictError, NotFoundError } from './errors.js';
import { DEFINITIONS_DIR } from './registry.js';

/** Where deleted records go when the trash is on: `<collection>/<time deleted>/<id>.icv.md`, out of Obsidian's sight. */
export const TRASH_DIR = '.icv-trash';

/** The time now as a folder name: an ISO time in UTC with `-` for `:`, which some file systems refuse. */
export function trashStamp(date = new Date()) {
    return date.toISOString().replace(/:/g, '-');
}

export const DB_FORMAT = 3;
export const DEFAULT_COLLECTIONS = ['blocks', 'pages'];

/** `db.yaml` as written (`text`), parsed (`info`), and its format number, of any version. */
export async function readDbInfo(root) {
    const file = path.join(path.resolve(root), 'db.yaml');
    let text;
    let info;
    try {
        text = await fsp.readFile(file, 'utf8');
        info = parseYaml(text);
    } catch (e) {
        if (e.code === 'ENOENT') {
            throw new AppError(`${file} not found: is ${path.resolve(root)} a database directory? For a new one, point general.dataDir at an empty folder and run \`init\` or \`serve\``, 500);
        }
        throw new AppError(`${file}: ${e.message}`, 500);
    }
    const format = Number(info.format);
    if (!Number.isInteger(format) || format < 1) {
        throw new AppError(`${file}: "format" must be a positive integer`, 500);
    }
    return { text, info, format };
}

function revOf(text) {
    return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/** The body of a file, also when its YAML is broken; empty when the frontmatter never closes. */
function bodyOf(text) {
    try {
        return splitFrontmatter(text).body;
    } catch {
        return '';
    }
}

/**
 * A broken file is shown whole, so its repaired source comes back with the
 * "---" lines and the body. Splits such text into `{yaml, body}`; bare
 * frontmatter, which never starts with "---", is returned as it is.
 */
function unwrapInput(input) {
    const opening = typeof input.yaml === 'string' && input.yaml.match(/^\uFEFF?---[ \t]*(\r?\n|$)/);
    if (!opening) {
        return input;
    }
    try {
        return { ...splitFrontmatter(input.yaml), ...(input.body === undefined ? {} : { body: input.body }) };
    } catch {
        // No closing line: everything after the opening one is frontmatter.
        return { ...input, yaml: input.yaml.slice(opening[0].length) };
    }
}

export class Store extends EventEmitter {
    /** With `trash`, deleted records move into TRASH_DIR instead of being deleted for good. */
    constructor(root, { trash = false } = {}) {
        super();
        this.root = path.resolve(root);
        this.trash = trash;
        this.trashDir = path.join(this.root, TRASH_DIR);
        this.dataDir = path.join(this.root, 'data');
        this.definitionsDir = path.join(this.root, DEFINITIONS_DIR);
        this.collections = new Map(); // name -> Map(id -> record)
        this.dbInfo = null;
        this.watchers = [];
        this.locks = new Map();
    }

    async load() {
        this.dbInfo = await this.#readDbInfo();
        await fsp.mkdir(this.dataDir, { recursive: true });
        for (const name of DEFAULT_COLLECTIONS) {
            await fsp.mkdir(path.join(this.dataDir, name), { recursive: true });
        }
        this.collections.clear();
        for (const entry of await fsp.readdir(this.dataDir, { withFileTypes: true })) {
            if (entry.isDirectory() && isSafeName(entry.name)) {
                await this.#loadCollection(entry.name);
            }
        }
        return this;
    }

    async #readDbInfo() {
        const { info, format } = await readDbInfo(this.root);
        if (format > DB_FORMAT) {
            throw new AppError(`the database is format ${format}, newer than this app supports (${DB_FORMAT})`, 500);
        }
        if (format < DB_FORMAT) {
            throw new AppError(`the database is format ${format} and needs upgrading to ${DB_FORMAT}: `
                + 'run `node src/app/cli.js upgrade --dry-run` to review the changes, then `upgrade --apply --backup <folder>`', 500);
        }
        return info;
    }

    async #loadCollection(name) {
        const records = new Map();
        this.collections.set(name, records);
        const dir = path.join(this.dataDir, name);
        for (const file of await fsp.readdir(dir)) {
            if (isRecordFile(file)) {
                const record = await this.#readRecord(name, idFromFile(file));
                if (record) {
                    records.set(record.id, record);
                }
            }
        }
    }

    filePath(collection, id) {
        return path.join(this.dataDir, collection, fileFromId(id));
    }

    /** Reads one record from disk; null when the file does not exist. A broken file still loads, with `error` set. */
    async #readRecord(collection, id) {
        const file = this.filePath(collection, id);
        let text;
        try {
            text = await fsp.readFile(file, 'utf8');
        } catch (e) {
            if (e.code === 'ENOENT') {
                return null;
            }
            throw e;
        }
        const record = { collection, id, path: file, rev: revOf(text), text };
        try {
            Object.assign(record, parseRecordText(text), { error: null });
        } catch (e) {
            Object.assign(record, { yaml: text, body: '', data: {}, error: e.message });
        }
        return record;
    }

    hasCollection(collection) {
        return this.collections.has(collection);
    }

    #collection(collection) {
        if (!isSafeName(collection)) {
            throw new AppError(`invalid collection name: ${collection}`);
        }
        const records = this.collections.get(collection);
        if (!records) {
            throw new NotFoundError(`no collection "${collection}"`);
        }
        return records;
    }

    list(collection) {
        return [...this.#collection(collection).values()].sort((a, b) => a.id.localeCompare(b.id));
    }

    get(collection, id) {
        return this.collections.get(collection)?.get(id) ?? null;
    }

    require(collection, id) {
        const record = this.#collection(collection).get(id);
        if (!record) {
            throw new NotFoundError(`no record "${id}" in ${collection}`);
        }
        return record;
    }

    /** Turns `{yaml}` (source text, kept as written, comments included) or `{data}` into frontmatter source. */
    static #toSource({ yaml, data }) {
        if (typeof yaml === 'string') {
            try {
                parseYaml(yaml);
            } catch (e) {
                throw new AppError(`invalid YAML: ${e.message}`);
            }
            return yaml;
        }
        if (data && typeof data === 'object' && !Array.isArray(data)) {
            return dumpYaml(data);
        }
        throw new AppError('send either "yaml" (text) or "data" (an object)');
    }

    async #withLock(key, fn) {
        const previous = this.locks.get(key) ?? Promise.resolve();
        const run = previous.then(fn, fn);
        const tail = run.catch(() => {});
        this.locks.set(key, tail);
        try {
            return await run;
        } finally {
            if (this.locks.get(key) === tail) {
                this.locks.delete(key);
            }
        }
    }

    async #writeTemp(dir, name, text) {
        const tmp = path.join(dir, `.${name}.${randomSuffix(8)}.tmp`);
        await fsp.writeFile(tmp, text, { flag: 'wx' });
        return tmp;
    }

    async #refresh(collection, id) {
        const record = await this.#readRecord(collection, id);
        const records = this.collections.get(collection);
        const old = records.get(id);
        if (record) {
            records.set(id, record);
        } else {
            records.delete(id);
        }
        if (old?.rev !== record?.rev) {
            this.emit('change', { collection, id, rev: record?.rev ?? null, deleted: !record });
        }
        return record;
    }

    /**
     * Creates a record under a new id, with a new `metadata` (its `created` time).
     * Never overwrites: the file is linked into place only if the name is free.
     */
    /** `fallback` names the id when `idHint` gives no slug; by default the collection's singular. */
    async create(collection, input, { idHint, id: wantedId, fallback } = {}) {
        if (!this.collections.has(collection)) {
            if (!isSafeName(collection)) {
                throw new AppError(`invalid collection name: ${collection}`);
            }
            await fsp.mkdir(path.join(this.dataDir, collection), { recursive: true });
            this.collections.set(collection, new Map());
        }
        const records = this.collections.get(collection);
        if (wantedId !== undefined && !isSafeName(wantedId)) {
            throw new AppError(`invalid id: ${wantedId}`);
        }
        const text = joinRecordText(withNewMetadata(Store.#toSource(input)), input.body ?? DEFAULT_BODY);
        const dir = path.join(this.dataDir, collection);
        for (let attempt = 0; attempt < 5; attempt++) {
            const id = wantedId ?? generateId(idHint, fallback ?? collection.replace(/s$/, ''), x => records.has(x));
            const file = this.filePath(collection, id);
            const tmp = await this.#writeTemp(dir, fileFromId(id), text);
            try {
                await fsp.link(tmp, file);
            } catch (e) {
                if (e.code === 'EEXIST') {
                    if (wantedId !== undefined) {
                        throw new ConflictError(`"${id}" already exists in ${collection}`);
                    }
                    continue;
                }
                throw e;
            } finally {
                await fsp.unlink(tmp).catch(() => {});
            }
            return this.#refresh(collection, id);
        }
        throw new AppError('could not find a free id', 500);
    }

    /**
     * Replaces a record's frontmatter, keeping its body. `rev` must match the
     * file as it is on disk now, so an edit made elsewhere is never overwritten.
     * `yaml` may also be the text of a whole file, which replaces the body too.
     */
    async update(collection, id, input, { rev } = {}) {
        this.require(collection, id);
        return this.#withLock(`${collection}/${id}`, async () => {
            const current = await this.#readRecord(collection, id);
            if (!current) {
                await this.#refresh(collection, id);
                throw new NotFoundError(`"${id}" was deleted`);
            }
            if (rev !== current.rev) {
                await this.#refresh(collection, id);
                throw new ConflictError(`"${id}" changed since it was read`, publicRecord(current));
            }
            const source = unwrapInput(input);
            const text = joinRecordText(Store.#toSource(source), source.body ?? bodyOf(current.text));
            const file = this.filePath(collection, id);
            const tmp = await this.#writeTemp(path.dirname(file), fileFromId(id), text);
            try {
                await fsp.rename(tmp, file);
            } catch (e) {
                await fsp.unlink(tmp).catch(() => {});
                throw e;
            }
            return this.#refresh(collection, id);
        });
    }

    async remove(collection, id, { rev } = {}) {
        this.require(collection, id);
        return this.#withLock(`${collection}/${id}`, async () => {
            const current = await this.#readRecord(collection, id);
            if (current && rev !== current.rev) {
                await this.#refresh(collection, id);
                throw new ConflictError(`"${id}" changed since it was read`, publicRecord(current));
            }
            const file = this.filePath(collection, id);
            const gone = this.trash ? this.#moveToTrash(collection, file) : fsp.unlink(file);
            await gone.catch(e => {
                if (e.code !== 'ENOENT') {
                    throw e;
                }
            });
            await this.#refresh(collection, id);
        });
    }

    // Each deletion gets a folder named after its time, so a record deleted twice keeps both copies under their own name.
    async #moveToTrash(collection, file) {
        const folder = path.join(this.trashDir, collection, trashStamp());
        await fsp.mkdir(folder, { recursive: true });
        await fsp.rename(file, path.join(folder, path.basename(file)));
    }

    /** Moves a file back from the trash as record `id`; refused when a record of that id exists. */
    async restore(collection, id, trashedFile) {
        this.#collection(collection);
        return this.#withLock(`${collection}/${id}`, async () => {
            const file = this.filePath(collection, id);
            if (this.get(collection, id) || fs.existsSync(file)) {
                throw new ConflictError(`"${id}" exists again, so the trashed copy cannot be restored; rename one of them first`);
            }
            await fsp.rename(trashedFile, file);
            return this.#refresh(collection, id);
        });
    }

    /** Watches data and definitions. Emits `change` for records and `definitions` for block types, themes and templates. */
    watch() {
        const pending = new Map();
        const later = (key, fn) => {
            clearTimeout(pending.get(key));
            pending.set(key, setTimeout(() => {
                pending.delete(key);
                fn().catch(e => this.emit('error', e));
            }, 60));
        };
        this.watchers.push(fs.watch(this.dataDir, { recursive: true }, (_event, filename) => {
            if (!filename) {
                return;
            }
            const parts = filename.split(/[\\/]/);
            if (parts.length === 1 && isSafeName(parts[0])) {
                later(`dir:${parts[0]}`, async () => {
                    const exists = fs.existsSync(path.join(this.dataDir, parts[0]));
                    if (exists && !this.collections.has(parts[0])) {
                        await this.#loadCollection(parts[0]);
                        this.emit('change', { collection: parts[0], id: null });
                    }
                });
            } else if (parts.length === 2 && isRecordFile(parts[1]) && this.collections.has(parts[0])) {
                later(filename, () => this.#refresh(parts[0], idFromFile(parts[1])));
            }
        }));
        if (fs.existsSync(this.definitionsDir)) {
            this.watchers.push(fs.watch(this.definitionsDir, { recursive: true }, () => {
                later('definitions', async () => this.emit('definitions'));
            }));
        }
        return this;
    }

    close() {
        for (const w of this.watchers) {
            w.close();
        }
        this.watchers = [];
    }
}

/** What the API returns for a record. */
export function publicRecord(record) {
    return {
        collection: record.collection,
        id: record.id,
        rev: record.rev,
        yaml: record.yaml,
        data: record.data,
        error: record.error,
    };
}
