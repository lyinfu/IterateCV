import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { startServer } from '../src/app/lib/server.js';
import { archivedLinkNotes } from '../src/app/lib/archive.js';
import { archivedAt, parseYaml, withArchived } from '../src/app/lib/record.js';

const BASE = 'speedwagon-anti-vampire-programme-2hx8c5';
const VARIANT = 'speedwagon-hamon-focus-7bqd3n';
const PAGE = 'default-en-3fr8ws';

async function serve(t) {
    const db = await tempDb();
    const { server, port } = await startServer({ general: { dataDir: db.dir, port: 0, defaultTheme: 'default' } });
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
    return { db, call };
}

test('archive: only metadata.archived changes, quoted, the other metadata kept', () => {
    const source = 'title: T # kept\nmetadata:\n  created: "2026-12-24T16:41:39.295Z"\n  note: [a]\nfields:\n  A: 1\n';
    const archived = withArchived(source, parseYaml(source), '2026-12-29T10:00:00.000Z');
    assert.equal(archived, 'title: T # kept\nmetadata:\n  created: "2026-12-24T16:41:39.295Z"\n  note:\n    - a\n  archived: "2026-12-29T10:00:00.000Z"\nfields:\n  A: 1\n');
    assert.equal(archivedAt(parseYaml(archived)), '2026-12-29T10:00:00.000Z');
    const back = withArchived(archived, parseYaml(archived), null);
    assert.equal(back, 'title: T # kept\nmetadata:\n  created: "2026-12-24T16:41:39.295Z"\n  note:\n    - a\nfields:\n  A: 1\n');
    assert.equal(withArchived('title: T\n', {}, null), 'title: T\n', 'nothing to remove');
    assert.equal(withArchived('title: T\n', {}, '2026-12-29T10:00:00.000Z'), 'title: T\nmetadata:\n  archived: "2026-12-29T10:00:00.000Z"\n');
});

test('archive: the API archives and unarchives, and lists archived files', async t => {
    const { db, call } = await serve(t);
    const before = (await call(`/api/data/blocks/${BASE}`)).body;
    const stale = await call(`/api/data/blocks/${BASE}/archive`, { method: 'POST', body: { archived: true, rev: 'old' } });
    assert.equal(stale.status, 409, 'the rev read is checked');

    const archived = (await call(`/api/data/blocks/${BASE}/archive`, { method: 'POST', body: { archived: true, rev: before.rev } })).body;
    const at = archived.data.metadata.archived;
    assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(archived.data.metadata.created, before.data.metadata.created);
    assert.equal(archived.yaml.replace(`\n  archived: "${at}"`, ''), before.yaml, 'nothing else changes');
    const file = await fsp.readFile(path.join(db.dir, 'data', 'blocks', `${BASE}.icv.md`), 'utf8');
    assert.match(file, /---\n%% Managed by IterateCV: edit the properties above. %%\n$/, 'the body is kept');

    const again = (await call(`/api/data/blocks/${BASE}/archive`, { method: 'POST', body: { archived: true, rev: archived.rev } })).body;
    assert.equal(again.data.metadata.archived, at, 'archiving again keeps the first time');
    const listed = (await call('/api/data/blocks')).body;
    assert.equal(listed.find(b => b.id === BASE).archived, at);
    assert.equal(listed.find(b => b.id === VARIANT).archived, null, 'not inherited');

    const page = (await call('/api/preview', { method: 'POST', body: { page: PAGE } })).body;
    assert.ok(page.warnings.some(w => /uses "Speedwagon \(Hamon focus\)".*inherits from the archived block/.test(w)));
    const copy = (await call(`/api/data/blocks/${BASE}/duplicate`, { method: 'POST', body: {} })).body;
    assert.equal(copy.data.metadata.archived, undefined, 'a copy starts active');

    const active = (await call(`/api/data/blocks/${BASE}/archive`, { method: 'POST', body: { archived: false, rev: again.rev } })).body;
    assert.equal(active.yaml, before.yaml);
});

test('archive: notes on the archived blocks an active record renders from', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const archive = async (collection, id) => {
        const record = db.store.get(collection, id);
        await db.store.update(collection, id, { yaml: withArchived(record.yaml, record.data, '2026-12-29T10:00:00.000Z') }, { rev: record.rev });
    };
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), []);
    await archive('blocks', VARIANT);
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), [`This page uses the archived block "Speedwagon (Hamon focus)" (${VARIANT}).`]);
    await archive('blocks', BASE);
    assert.equal(archivedLinkNotes(db.store, 'pages', PAGE).length, 1, 'the block used is named first');
    assert.deepEqual(archivedLinkNotes(db.store, 'blocks', VARIANT), [], 'an archived record gets no notes');
    assert.match(archivedLinkNotes(db.store, 'blocks', 'speedwagon-parody-5mz1rk')[0], /inherits from the archived block/);
    const draft = { collection: 'pages', id: PAGE, data: { type: 'cv', sections: [] } };
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE, draft), [], 'unsaved edits count');
    await archive('pages', PAGE);
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), []);
});
