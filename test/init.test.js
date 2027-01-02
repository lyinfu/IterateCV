import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createDatabase, databaseState, openOrCreateDatabase } from '../src/app/lib/init.js';
import { DB_FORMAT, Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { checkDatabase } from '../src/app/lib/doctor.js';
import { renderPage } from '../src/app/lib/render.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app', 'cli.js');

async function tempFolder(t) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-init-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    return dir;
}

test('init: a new database in an empty folder opens, is clean, and takes blocks of the app\'s own types', async t => {
    const dir = path.join(await tempFolder(t), 'db');
    await fsp.mkdir(dir);
    await fsp.writeFile(path.join(dir, '.DS_Store'), '');
    assert.deepEqual(await databaseState(dir), { kind: 'empty' }, 'files the system leaves do not count');

    await createDatabase(dir);
    assert.match(await fsp.readFile(path.join(dir, 'db.yaml'), 'utf8'), new RegExp(`^app: iteratecv\\nformat: ${DB_FORMAT}\\n$`, 'm'));
    const store = await new Store(dir).load();
    const registry = await loadRegistry(dir);
    const ctx = { store, registry, config: { general: {} } };
    assert.deepEqual(checkDatabase(ctx), []);

    const block = await store.create('blocks', { data: { type: '_work', title: 'Acme', fields: { name: 'Acme', startDate: '2020' } } });
    await store.create('pages', { data: { type: '_cv', sections: [{ blocks: [{ use: `[[${block.id}.icv]]` }] }] } }, { id: 'cv' });
    const { html, warnings } = renderPage(ctx, 'cv');
    assert.deepEqual(warnings, []);
    assert.match(html, /<body class="cv theme-_default">/);
    assert.match(html, /<h3 class="cv-entry__title">Acme<\/h3>/);

    await assert.rejects(createDatabase(dir), /is a database already/);
    assert.deepEqual(await openOrCreateDatabase(dir), { created: false });
});

test('init: a missing folder, or one with files, is left alone and explained', async t => {
    const parent = await tempFolder(t);
    const missing = path.join(parent, 'typo');
    await assert.rejects(openOrCreateDatabase(missing), /typo does not exist: for a new database, create it as an empty folder; otherwise check general\.dataDir/);
    await assert.rejects(fsp.access(missing));

    const notes = path.join(parent, 'notes');
    await fsp.mkdir(notes);
    await fsp.writeFile(path.join(notes, 'todo.md'), 'mine');
    await assert.rejects(createDatabase(notes), /notes has files but no db\.yaml, so it is not a database, and a new one is only made in an empty folder$/);

    await fsp.mkdir(path.join(notes, '.obsidian'));
    await assert.rejects(openOrCreateDatabase(notes), /it looks like an Obsidian vault: for a v1 vault, run `migrate <vault> --to <folder>`/);
    assert.deepEqual((await fsp.readdir(notes)).sort(), ['.obsidian', 'todo.md'], 'nothing is written');

    const file = path.join(parent, 'cv.md');
    await fsp.writeFile(file, 'mine');
    assert.deepEqual(await databaseState(file), { kind: 'file' });
    await assert.rejects(openOrCreateDatabase(file), /cv\.md is a file, not a folder: point general\.dataDir in config\.yaml at a database folder/);
    assert.equal(await fsp.readFile(file, 'utf8'), 'mine');

    const opened = await new Store(notes).load().catch(e => e);
    assert.match(opened.message, /For a new one, point general\.dataDir at an empty folder and run `init` or `serve`/);
});

test('init: the command makes the database named by config.yaml, once', async t => {
    const parent = await tempFolder(t);
    await fsp.mkdir(path.join(parent, 'db'));
    const config = path.join(parent, 'config.yaml');
    await fsp.writeFile(config, 'general:\n  dataDir: ./db\n');
    const run = () => promisify(execFile)(process.execPath, [CLI, 'init', '-c', config]);
    const { stdout } = await run();
    assert.equal(stdout, `Created a new database in ${path.join(parent, 'db')}\n`);
    await assert.rejects(run(), e => e.code === 1 && /error: .* is a database already/.test(e.stderr));
});
