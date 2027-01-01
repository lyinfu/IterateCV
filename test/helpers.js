import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';

export const EXAMPLE_DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'example', 'db');
const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app');

/**
 * The app's browser modules, which import each other and their dependencies by
 * the URLs the server gives them: loads copies whose imports point at files.
 */
export async function loadAppModules() {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-app-'));
    const urls = {
        '/vendor/js-yaml.mjs': import.meta.resolve('js-yaml'),
        '/top-level-key.js': pathToFileURL(path.join(APP_DIR, 'lib', 'top-level-key.js')).href,
        '/content-markdown.js': pathToFileURL(path.join(APP_DIR, 'lib', 'content-markdown.js')).href,
        '/line-diff.js': pathToFileURL(path.join(APP_DIR, 'lib', 'line-diff.js')).href,
        '/field-schema.js': pathToFileURL(path.join(APP_DIR, 'lib', 'field-schema.js')).href,
        '/options.js': pathToFileURL(path.join(APP_DIR, 'lib', 'options.js')).href,
        '/section-lines.js': pathToFileURL(path.join(APP_DIR, 'lib', 'section-lines.js')).href,
        '/ui.js': pathToFileURL(path.join(APP_DIR, 'ui.js')).href,
        '/shortcuts.js': pathToFileURL(path.join(dir, 'shortcuts.mjs')).href,
        '/context-menu.js': pathToFileURL(path.join(dir, 'context-menu.mjs')).href,
        '/builder.js': pathToFileURL(path.join(dir, 'builder.mjs')).href,
        '/writer.js': pathToFileURL(path.join(dir, 'writer.mjs')).href,
        '/review.js': pathToFileURL(path.join(dir, 'review.mjs')).href,
        '/diff-view.js': pathToFileURL(path.join(dir, 'diff-view.mjs')).href,
        '/form.js': pathToFileURL(path.join(dir, 'form.mjs')).href,
        '/actions.js': pathToFileURL(path.join(dir, 'actions.mjs')).href,
    };
    for (const name of ['context-menu', 'shortcuts', 'builder', 'writer', 'review', 'diff-view', 'form', 'actions']) {
        const source = await fsp.readFile(path.join(APP_DIR, `${name}.js`), 'utf8');
        const linked = source.replace(/from '(\/[^']+)'/g, (match, url) => `from ${JSON.stringify(urls[url] ?? url)}`);
        await fsp.writeFile(path.join(dir, `${name}.mjs`), linked);
    }
    return {
        builder: await import(urls['/builder.js']),
        writer: await import(urls['/writer.js']),
        review: await import(urls['/review.js']),
        form: await import(urls['/form.js']),
        actions: await import(urls['/actions.js']),
        shortcuts: await import(urls['/shortcuts.js']),
    };
}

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
