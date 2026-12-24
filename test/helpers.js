import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';

export const EXAMPLE_DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'example', 'db');

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Writes until `isSeen` holds, or fails after `timeout` ms. On macOS a recursive
 * fs.watch is not live as soon as it is started, and changes made before then are
 * dropped rather than delivered late, so a single write can go unnoticed.
 */
export async function writeUntilSeen(write, isSeen, { timeout = 5000, rewriteEvery = 250 } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        await write();
        const rewriteAt = Math.min(Date.now() + rewriteEvery, deadline);
        while (Date.now() < rewriteAt) {
            if (await isSeen()) {
                return;
            }
            await sleep(25);
        }
    }
    throw new Error(`the watcher did not report the write within ${timeout} ms`);
}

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
