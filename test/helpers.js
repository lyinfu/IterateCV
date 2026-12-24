import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';

export const EXAMPLE_DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'example', 'db');

/** A throwaway copy of the example database. */
export async function tempDb() {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-'));
    await fsp.cp(EXAMPLE_DB, dir, { recursive: true });
    const store = await new Store(dir).load();
    const registry = await loadRegistry(dir);
    return {
        dir,
        store,
        registry,
        ctx: { store, registry, config: { general: { defaultTheme: 'default' } } },
        write: (rel, text) => fsp.writeFile(path.join(dir, rel), text),
        cleanup: () => {
            store.close();
            return fsp.rm(dir, { recursive: true, force: true });
        },
    };
}
