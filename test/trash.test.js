import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { Store, TRASH_DIR } from '../src/app/lib/store.js';
import { listTrash, purgeTrash, restoreFromTrash } from '../src/app/lib/trash.js';
import { startServer } from '../src/app/lib/server.js';

const BLOCK = 'statement-9tq3vx';

// The example database may ship files in its trash; each test starts from an empty one.
async function trashingStore(t) {
    const db = await tempDb();
    db.store.close();
    await fsp.rm(path.join(db.dir, TRASH_DIR), { recursive: true, force: true });
    const store = await new Store(db.dir, { trash: true }).load();
    t.after(async () => {
        store.close();
        await fsp.rm(db.dir, { recursive: true, force: true });
    });
    return { dir: db.dir, store };
}

test('trash: off, a deleted record is gone for good', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const before = await listTrash(db.store);
    const record = db.store.get('blocks', BLOCK);
    await db.store.remove('blocks', BLOCK, { rev: record.rev });
    assert.equal(fs.existsSync(db.store.filePath('blocks', BLOCK)), false);
    assert.deepEqual(await listTrash(db.store), before);
});

test('trash: deleted records are kept, listed newest first, restored as they were', async t => {
    const { dir, store } = await trashingStore(t);
    const record = store.get('blocks', BLOCK);
    const original = await fsp.readFile(store.filePath('blocks', BLOCK), 'utf8');
    await store.remove('blocks', BLOCK, { rev: record.rev });
    assert.equal(store.get('blocks', BLOCK), null);
    const page = store.get('pages', 'parody-en-7xn4dq');
    await store.remove('pages', page.id, { rev: page.rev });

    const items = await listTrash(store);
    assert.deepEqual(items.map(i => [i.collection, i.id]), [['pages', 'parody-en-7xn4dq'], ['blocks', BLOCK]]);
    assert.equal(items[1].title, record.data.title ?? BLOCK);
    assert.match(items[1].deleted, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.ok(items[1].key.startsWith(`blocks/`));

    const restored = await restoreFromTrash(store, items[1].key);
    assert.equal(restored.id, BLOCK);
    assert.equal(store.get('blocks', BLOCK).rev, restored.rev);
    assert.equal(await fsp.readFile(store.filePath('blocks', BLOCK), 'utf8'), original, 'metadata and body as they were');
    assert.deepEqual((await listTrash(store)).map(i => i.id), ['parody-en-7xn4dq']);
    assert.ok(!fs.existsSync(path.join(dir, TRASH_DIR, 'blocks')), 'empty folders go');

    await purgeTrash(store);
    assert.deepEqual(await listTrash(store), []);
});

test('trash: a record deleted twice keeps both copies; restoring over an existing id is refused', async t => {
    const { store } = await trashingStore(t);
    await store.remove('blocks', BLOCK, { rev: store.get('blocks', BLOCK).rev });
    await new Promise(r => setTimeout(r, 5));
    await store.create('blocks', { yaml: 'type: statement\ntitle: Second\n' }, { id: BLOCK });
    await store.remove('blocks', BLOCK, { rev: store.get('blocks', BLOCK).rev });
    const items = await listTrash(store);
    assert.equal(items.length, 2);
    assert.equal(items[0].title, 'Second', 'newest first');
    await restoreFromTrash(store, items[0].key);
    assert.equal(store.get('blocks', BLOCK).data.title, 'Second');
    await assert.rejects(restoreFromTrash(store, items[1].key), /exists again/);
    await purgeTrash(store, [items[1].key]);
    assert.deepEqual(await listTrash(store), []);
    await assert.rejects(restoreFromTrash(store, '../../data/blocks/x'), /not a trashed record/);
});

test('trash: the API lists, restores and empties it', async t => {
    const db = await tempDb();
    const { server, port } = await startServer({ general: { dataDir: db.dir, port: 0, defaultTheme: 'default', trash: true } });
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(r => server.close(r));
        await db.cleanup();
    });
    const call = async (url, { method = 'GET', body } = {}) => {
        const res = await fetch(`http://127.0.0.1:${port}${url}`, {
            method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, body: await res.json() };
    };
    const plan = (await call('/api/plans/delete', { method: 'POST', body: { collection: 'pages', id: 'parody-en-7xn4dq' } })).body;
    await call('/api/changes', { method: 'POST', body: { changes: plan.changes } });
    const trash = (await call('/api/trash')).body;
    assert.equal(trash.enabled, true);
    assert.deepEqual(trash.items.map(i => i.id), ['parody-en-7xn4dq']);
    assert.equal((await call('/api/trash', { method: 'POST', body: { restore: trash.items[0].key } })).body.id, 'parody-en-7xn4dq');
    assert.equal((await call('/api/data/pages/parody-en-7xn4dq')).status, 200);
    assert.equal((await call('/api/trash', { method: 'POST', body: { purge: 'all' } })).status, 200);
    assert.equal((await call('/api/trash', { method: 'POST', body: {} })).status, 400);
});
