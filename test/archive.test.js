import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { startServer } from '../src/app/lib/server.js';
import { archivedLinkNotes } from '../src/app/lib/archive.js';
import { archivedAt, parseYaml, withArchived } from '../src/app/lib/record.js';
import { planArchive, planDelete, retiringVariants } from '../src/app/lib/retire.js';
import { applyChanges } from '../src/app/lib/changes.js';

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

test('archive: the API plans archiving, applied as a change set, and lists archived files', async t => {
    const { db, call } = await serve(t);
    const plan = async body => (await call('/api/plans/archive', { method: 'POST', body })).body;
    const apply = async changes => call('/api/changes', { method: 'POST', body: { changes } });
    const before = (await call(`/api/data/blocks/${BASE}`)).body;

    const archiving = await plan({ collection: 'blocks', id: BASE });
    assert.deepEqual(archiving.changes.map(c => [c.op, c.id]), [['update', BASE]], 'both variants are used by active pages');
    assert.match(archiving.notes.join(' '), /Variants still in use stay active/);
    assert.equal((await apply(archiving.changes)).status, 200);
    assert.equal((await apply(archiving.changes)).status, 409, 'the rev planned against is checked');

    const archived = (await call(`/api/data/blocks/${BASE}`)).body;
    const at = archived.data.metadata.archived;
    assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(archived.yaml.replace(`\n  archived: "${at}"`, ''), before.yaml, 'nothing else changes');
    const file = await fsp.readFile(path.join(db.dir, 'data', 'blocks', `${BASE}.icv.md`), 'utf8');
    assert.match(file, /---\n%% Managed by IterateCV: edit the properties above. %%\n$/, 'the body is kept');
    assert.deepEqual((await plan({ collection: 'blocks', id: BASE })).changes, [], 'already archived');

    const listed = (await call('/api/data/blocks')).body;
    assert.equal(listed.find(b => b.id === BASE).archived, at);
    assert.equal(listed.find(b => b.id === VARIANT).archived, null, 'not inherited');
    const page = (await call('/api/preview', { method: 'POST', body: { page: PAGE } })).body;
    assert.ok(page.warnings.some(w => /uses "Speedwagon \(Hamon focus\)".*inherits from the archived block/.test(w)));
    const copy = (await call(`/api/data/blocks/${BASE}/duplicate`, { method: 'POST', body: {} })).body;
    assert.equal(copy.data.metadata.archived, undefined, 'a copy starts active');

    const unarchiving = await plan({ collection: 'blocks', id: BASE, archived: false });
    assert.equal(unarchiving.changes[0].archived, true, 'a change to an archived file is marked');
    await apply(unarchiving.changes);
    assert.equal((await call(`/api/data/blocks/${BASE}`)).body.yaml, before.yaml);
    assert.equal((await call('/api/plans/archive', { method: 'POST', body: { collection: 'nope', id: BASE } })).status, 400);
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

test('archive: variants that nothing active uses go along, unless asked not to', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const parodyPage = db.store.get('pages', 'parody-en-7xn4dq');
    await db.store.update('pages', parodyPage.id, { yaml: withArchived(parodyPage.yaml, parodyPage.data, '2026-12-29T10:00:00.000Z') }, { rev: parodyPage.rev });
    // The parody variant is used only by the archived page; the Hamon one by an active page.
    const { retiring } = retiringVariants(db.store, BASE);
    assert.deepEqual(retiring.map(v => v.id), ['speedwagon-parody-5mz1rk']);
    const plan = planArchive(db.store, db.store.get('blocks', BASE));
    assert.deepEqual(plan.changes.map(c => c.id), [BASE, 'speedwagon-parody-5mz1rk']);
    assert.match(plan.title, /and its unused variants/);
    assert.match(plan.notes.join(' '), /archived with it: “Speedwagon \(parody\)”.*stay active.*“Speedwagon \(Hamon focus\)”/s);
    const only = planArchive(db.store, db.store.get('blocks', BASE), { variants: false });
    assert.deepEqual(only.changes.map(c => c.id), [BASE]);
    assert.deepEqual(only.retiring, ['speedwagon-parody-5mz1rk'], 'still listed, for the other choice');
    assert.match(only.notes.join(' '), /nothing active uses stay active/);
    const page = planArchive(db.store, db.store.get('pages', PAGE));
    assert.deepEqual(page.changes.map(c => c.id), [PAGE], 'a page archives alone');
});

test('delete: a page, an unused block, and a used one, which is pushed first', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const page = planDelete(db.store, db.store.get('pages', PAGE));
    assert.deepEqual(page.changes.map(c => [c.op, c.id]), [['delete', PAGE]]);
    assert.match(page.notes[0], /the blocks it uses are kept/);

    const lone = await db.store.create('blocks', { yaml: 'type: award\ntitle: Lone\nremarks: a note\n' }, { idHint: 'Lone' });
    const unused = planDelete(db.store, db.store.get('blocks', lone.id));
    assert.deepEqual(unused.changes.map(c => [c.op, c.id]), [['delete', lone.id]]);
    assert.deepEqual(unused.notes, ['Nothing uses “Lone”.', 'Its remarks are deleted with it: “a note”']);

    const used = planDelete(db.store, db.store.get('blocks', VARIANT));
    assert.equal(used.title, 'Delete “Speedwagon (Hamon focus)”');
    assert.deepEqual(used.changes.map(c => [c.op, c.id]), [['update', PAGE], ['delete', VARIANT]]);
    assert.match(used.notes[0], /is used, so deleting it moves what it holds into what uses it first/);
    assert.match(used.notes[1], /Copies the fields/);
    await applyChanges(db.store, used.changes);
    assert.equal(db.store.get('blocks', VARIANT), null);
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), []);
});
