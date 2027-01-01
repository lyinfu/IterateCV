import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { Store } from '../src/app/lib/store.js';
import { startServer } from '../src/app/lib/server.js';
import { archivedLinkNotes } from '../src/app/lib/archive.js';
import { archivedAt, parseYaml, withArchived } from '../src/app/lib/record.js';
import { planArchive, planArchiveMany, planDelete, planReplaceBlock, retireCandidates, retiringVariants } from '../src/app/lib/retire.js';
import { applyChanges } from '../src/app/lib/changes.js';
import { renderVariantsPreview } from '../src/app/lib/render.js';
import { replaceTopLevelKey, withReferences } from '../src/app/lib/port.js';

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
    const draft = { collection: 'pages', id: PAGE, data: { type: '_cv', sections: [] } };
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE, draft), [], 'unsaved edits count');
    await archive('pages', PAGE);
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), []);
});

test('archive: the variants preview leaves archived blocks out, except the open one and the bases of those shown', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const PARODY = 'speedwagon-parody-5mz1rk';
    const archive = async id => {
        const record = db.store.get('blocks', id);
        await db.store.update('blocks', id, { yaml: withArchived(record.yaml, record.data, '2026-12-29T10:00:00.000Z') }, { rev: record.rev });
    };
    const shown = (id, options) => renderVariantsPreview(db.ctx, id, options).variants.map(v => [v.id, v.depth, v.archived]);

    await archive(VARIANT);
    assert.deepEqual(shown(PARODY), [[BASE, 0, false], [PARODY, 1, false]]);
    assert.doesNotMatch(renderVariantsPreview(db.ctx, PARODY).html, /deployed Hamon techniques/);
    assert.deepEqual(shown(VARIANT), [[BASE, 0, false], [VARIANT, 1, true], [PARODY, 1, false]], 'the open block shows though archived');
    const opened = renderVariantsPreview(db.ctx, VARIANT).html;
    assert.equal((opened.match(/class="cv-section [^"]*cv-variant--archived/g) ?? []).length, 1, 'the archived one gets a badge');
    assert.match(opened, /class="cv-section [^"]*cv-variant--open cv-variant--archived/);
    assert.deepEqual(shown(PARODY, { focus: VARIANT }), shown(VARIANT), 'so does the one being edited');

    await archive(BASE);
    assert.deepEqual(shown(PARODY), [[BASE, 0, true], [PARODY, 1, false]], 'an archived base stays above an active variant');
    await archive(PARODY);
    assert.deepEqual(shown(PARODY), [[BASE, 0, true], [PARODY, 1, true]], 'the way to the open block stays');
    assert.ok(renderVariantsPreview(db.ctx, PARODY).deps.includes(`blocks/${VARIANT}`), 'a hidden member is still depended on');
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
    assert.deepEqual(unused.notes, ['Nothing uses “Lone”.', 'Its remarks are deleted with it: “a note”', 'The trash is off (general.trash in config.yaml), so the file is deleted for good.']);

    const used = planDelete(db.store, db.store.get('blocks', VARIANT));
    assert.equal(used.title, 'Delete “Speedwagon (Hamon focus)”');
    assert.deepEqual(used.changes.map(c => [c.op, c.id]), [['update', PAGE], ['delete', VARIANT]]);
    assert.match(used.notes[0], /is used, so deleting it moves what it holds into what uses it first/);
    assert.match(used.notes[1], /Copies the fields/);
    await applyChanges(db.store, used.changes);
    assert.equal(db.store.get('blocks', VARIANT), null);
    assert.deepEqual(archivedLinkNotes(db.store, 'pages', PAGE), []);
});

/** The page or block as a file that no longer parses, its links still in its text. */
async function breakFile(db, collection, id) {
    const file = path.join(db.dir, 'data', collection, `${id}.icv.md`);
    const text = await fsp.readFile(file, 'utf8');
    await fsp.writeFile(file, text.replace(/^---\n/, '---\nfields: [unclosed\n'));
    return new Store(db.dir).load();
}

test('delete: a used block that cannot be read, or does not resolve, goes alone, with a warning naming its users', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const unreadable = await breakFile(db, 'blocks', VARIANT);
    const plan = planDelete(unreadable, unreadable.get('blocks', VARIANT));
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['delete', VARIANT]]);
    assert.equal(plan.notes[0], `Deletes “${VARIANT}”.`);
    assert.match(plan.warnings[0], /cannot be read, so what it holds cannot be moved into what uses it: “Joseph Joestar — Default \(EN\)” will link to a missing block/);

    const other = await tempDb();
    t.after(() => other.cleanup());
    const baseless = await breakFile(other, 'blocks', BASE);
    const unresolved = planDelete(baseless, baseless.get('blocks', VARIANT));
    assert.deepEqual(unresolved.changes.map(c => [c.op, c.id]), [['delete', VARIANT]]);
    assert.match(unresolved.warnings[0], /does not resolve from the database, so what it holds cannot be moved/);
});

test('delete and retire: a file that cannot be read but links a block counts as using it', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    assert.ok(!retireCandidates(db.store).some(c => c.id === VARIANT));
    const store = await breakFile(db, 'pages', PAGE);
    const plan = planDelete(store, store.get('blocks', VARIANT));
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['delete', VARIANT]]);
    assert.equal(plan.notes[0], 'Deletes “Speedwagon (Hamon focus)”.');
    assert.match(plan.warnings[0], new RegExp(`“${PAGE}” cannot be read but links “Speedwagon \\(Hamon focus\\)”, and will link to a missing block`));
    assert.ok(!retireCandidates(store).some(c => c.id === VARIANT), 'not offered for retiring either');
});

test('replace: refused when only the replacement, or what it is built on, uses the block', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    await applyChanges(db.store, planArchive(db.store, db.store.get('blocks', 'speedwagon-parody-5mz1rk')).changes);
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', BASE), db.store.get('blocks', VARIANT)),
        /only “Speedwagon \(Hamon focus\)”, or what it is built on, uses “Speedwagon Anti-Vampire Programme” among active files/);
});

test('replace: what uses a block points at another, overrides kept, and the block stays as it was', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const PARODY = 'speedwagon-parody-5mz1rk';
    const before = db.store.get('pages', PAGE);
    const plan = planReplaceBlock(db.store, db.store.get('blocks', VARIANT), db.store.get('blocks', PARODY));
    assert.equal(plan.title, 'Replace “Speedwagon (Hamon focus)” with “Speedwagon (parody)”');
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['update', PAGE]]);
    const pageAfter = parseYaml(plan.changes[0].yaml);
    const entries = pageAfter.sections.flatMap(s => s.blocks);
    assert.ok(entries.some(e => e.use === `[[${PARODY}.icv]]`));
    assert.ok(!entries.some(e => e.use === `[[${VARIANT}.icv]]`));
    const changedLines = plan.changes[0].yaml.split('\n').filter(line => !before.yaml.split('\n').includes(line));
    assert.ok(changedLines.every(line => line.includes(PARODY)), 'only the use lines change');
    assert.match(plan.notes[0], /Points 1 page entry that used .* at .*overrides are kept/);

    await applyChanges(db.store, plan.changes);
    assert.equal(archivedAt(db.store.get('blocks', VARIANT).data), null);
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', VARIANT), db.store.get('blocks', PARODY)), /nothing active uses/);
});

test('replace: variants move to the new block, except those it is built on, and archived files stay', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const parodyPage = db.store.get('pages', 'parody-en-7xn4dq');
    await db.store.update('pages', parodyPage.id, { yaml: withArchived(parodyPage.yaml, parodyPage.data, '2026-12-29T10:00:00.000Z') }, { rev: parodyPage.rev });
    // Replacing the base with one of its own variants: the other variant moves onto it.
    const plan = planReplaceBlock(db.store, db.store.get('blocks', BASE), db.store.get('blocks', VARIANT));
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['update', 'speedwagon-parody-5mz1rk']]);
    assert.equal(parseYaml(plan.changes[0].yaml).use, `[[${VARIANT}.icv]]`);
    assert.match(plan.notes.join(' '), /inherits from “Speedwagon Anti-Vampire Programme”, which stays its base/);

    const hamon = db.store.get('blocks', 'hamon-academy-6pf2jw');
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', VARIANT), hamon), /only be replaced with one of its type/);
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', VARIANT), db.store.get('blocks', VARIANT)), /cannot replace itself/);
    await applyChanges(db.store, planArchive(db.store, db.store.get('blocks', 'speedwagon-parody-5mz1rk')).changes);
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', VARIANT), db.store.get('blocks', 'speedwagon-parody-5mz1rk')), /is archived/);
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', VARIANT), null), /choose the block/);

    // The archived page keeps using the parody variant it used.
    assert.throws(() => planReplaceBlock(db.store, db.store.get('blocks', 'speedwagon-parody-5mz1rk'), db.store.get('blocks', VARIANT)),
        /nothing active uses/, 'the archived page keeps using the block it used');
});

test('replace: a page with references gets them refreshed', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const PARODY = 'speedwagon-parody-5mz1rk';
    const page = db.store.get('pages', PAGE);
    const { data } = withReferences(db.store, page.data);
    await db.store.update('pages', PAGE, { yaml: replaceTopLevelKey(page.yaml, 'references', data.references) }, { rev: page.rev });
    const plan = planReplaceBlock(db.store, db.store.get('blocks', VARIANT), db.store.get('blocks', PARODY));
    const references = Object.keys(parseYaml(plan.changes[0].yaml).references);
    assert.ok(references.includes(`[[${PARODY}.icv]]`));
    assert.ok(!references.includes(`[[${VARIANT}.icv]]`));
});

test('retire: candidates are active blocks nothing active uses, and archiving them is one change set', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const ids = () => retireCandidates(db.store).map(c => c.id);
    assert.deepEqual(ids(), [], 'every example block is in use');

    const parodyPage = db.store.get('pages', 'parody-en-7xn4dq');
    await applyChanges(db.store, planArchive(db.store, parodyPage).changes);
    // The parody variant is used only by the archived page now.
    assert.deepEqual(ids(), ['speedwagon-parody-5mz1rk']);
    const [parody] = retireCandidates(db.store);
    assert.deepEqual(parody.users, [{ collection: 'pages', id: 'parody-en-7xn4dq', title: 'Joseph Joestar — Parody (EN)', archived: true }]);
    assert.equal(parody.type, 'employment');

    const defaultPage = db.store.get('pages', PAGE);
    await applyChanges(db.store, planArchive(db.store, defaultPage).changes);
    // With both pages archived, a base whose variants all go is a candidate too.
    assert.ok(ids().includes(BASE));
    assert.ok(ids().includes(VARIANT));
    const lone = await db.store.create('blocks', { yaml: 'type: award\ntitle: Lone\n' }, { idHint: 'Lone' });
    assert.deepEqual(retireCandidates(db.store).find(c => c.id === lone.id).users, [], 'used by nothing');

    const plan = planArchiveMany(db.store, [{ collection: 'blocks', id: BASE }, { collection: 'blocks', id: lone.id }]);
    assert.equal(plan.title, 'Archive 2 files');
    assert.deepEqual(plan.changes.map(c => c.id), [BASE, lone.id], 'variants go only when chosen');
    await applyChanges(db.store, plan.changes);
    assert.ok(!ids().includes(BASE));
    const again = planArchiveMany(db.store, [{ collection: 'blocks', id: BASE }, { collection: 'blocks', id: BASE }]);
    assert.deepEqual(again.changes, []);
    assert.match(again.notes.join(' '), /1 of those chosen are archived already/, 'a file chosen twice counts once');
    const twice = planArchiveMany(db.store, [{ collection: 'blocks', id: VARIANT }, { collection: 'blocks', id: VARIANT }]);
    assert.equal(twice.title, 'Archive 1 file');
    assert.deepEqual(twice.changes.map(c => c.id), [VARIANT]);
    assert.throws(() => planArchiveMany(db.store, []), /choose the files/);
});
