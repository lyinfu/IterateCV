import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDb } from './helpers.js';
import { applyChanges } from '../src/app/lib/changes.js';
import { planPushBlock } from '../src/app/lib/push.js';
import { refreshReferencesSource } from '../src/app/lib/port.js';
import { Resolver } from '../src/app/lib/resolve.js';

const without = ({ id, chain, ...data }) => data;

/** What every page entry and every block other than `except` renders, by where it is. */
function everything(store, except) {
    const resolver = new Resolver(store);
    const all = {};
    for (const page of store.list('pages')) {
        page.data.sections.forEach((section, si) => section.blocks.forEach((entry, ei) => {
            const resolved = resolver.entry(entry, page.data, []);
            all[`${page.id} ${si}.${ei}`] = resolved.kind === 'block' ? without(resolved.block) : resolved;
        }));
    }
    for (const block of store.list('blocks').filter(b => b.id !== except)) {
        all[block.id] = without(resolver.block(block.id));
    }
    return all;
}

/** Pushes block `id`, checking that planning wrote nothing and everything renders as before. */
async function push(store, id) {
    const before = everything(store, id);
    const revs = store.list('pages').map(p => p.rev);
    const plan = planPushBlock(store, store.get('blocks', id));
    assert.deepEqual(store.list('pages').map(p => p.rev), revs, 'planning writes nothing');
    await applyChanges(store, plan.changes);
    assert.equal(store.get('blocks', id), null, 'the pushed block is deleted');
    assert.deepEqual(everything(store, id), before, 'everything renders as before');
    return plan;
}

test('push: a variant goes into the page entries that use it, which then use its base', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const plan = await push(db.store, 'speedwagon-parody-5mz1rk');
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['update', 'parody-en-7xn4dq'], ['delete', 'speedwagon-parody-5mz1rk']]);
    const entry = db.store.get('pages', 'parody-en-7xn4dq').data.sections[1].blocks[0];
    assert.deepEqual(Object.keys(entry), ['title', 'use', 'fields', 'content']);
    assert.equal(entry.use, '[[speedwagon-anti-vampire-programme-2hx8c5.icv]]');
    assert.match(db.store.get('pages', 'parody-en-7xn4dq').yaml, /\n {10}- "This page overrides the content for itself only"\nmetadata:\n/, 'other entries stay as written');
    assert.match(plan.notes[0], /^Copies the fields of “Speedwagon \(parody\)” \(title, fields\.FormalName, fields\.Position, content\) into 1 page entry, which no longer follow it, then deletes it\.$/);
});

test('push: a base goes into its variants, which become base blocks, keeping what they wrote', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const variant = db.store.get('blocks', 'speedwagon-hamon-focus-7bqd3n');
    await db.store.update('blocks', variant.id, { yaml: `# kept\n${variant.yaml}\nremarks: also kept` }, { rev: variant.rev });
    const plan = await push(db.store, 'speedwagon-anti-vampire-programme-2hx8c5');
    assert.deepEqual(plan.changes.map(c => c.op), ['update', 'update', 'delete']);
    assert.ok(plan.notes.includes('It has no base, so its variants become base blocks.'), 'only what applies is said');
    assert.match(db.store.get('blocks', 'speedwagon-parody-5mz1rk').yaml,
        /\nfields:\n {2}FormalName: "Dio's Diabolical Deeds Division"\n {2}Position: "[^"]+"\n {2}StartDate: 1938-03-01\n/,
        'fields it wrote stay as written; those it gains follow them');
    assert.ok(plan.notes.some(n => n.startsWith('Its remarks are deleted with it: “The facts of the role.')));
    const pushed = db.store.get('blocks', 'speedwagon-hamon-focus-7bqd3n');
    assert.match(pushed.yaml, /^# kept\ntitle: Speedwagon \(Hamon focus\)\ntype: employment\nlang: en\nfields:\n {2}FormalName: /, 'comments kept, gained keys where use was');
    assert.equal(pushed.data.use, undefined);
    assert.equal(pushed.data.remarks, 'also kept', 'a variant keeps its own remarks, not the base\'s');
    assert.deepEqual(Object.keys(pushed.data), ['title', 'type', 'lang', 'fields', 'content', 'metadata', 'remarks'], 'gained keys are written where use was');
    assert.equal(pushed.data.metadata.created, variant.data.metadata.created, 'a variant keeps its own metadata, not the base\'s');
});

test('push: a variant of a variant moves onto the base, gaining the middle one\'s fields', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const child = await db.store.create('blocks', {
        yaml: 'title: Parody, Tokyo\nuse: "[[speedwagon-parody-5mz1rk.icv]]"\nfields:\n  Location: Tokyo # where\n',
    }, { idHint: 'Parody, Tokyo' });
    await push(db.store, 'speedwagon-parody-5mz1rk');
    const moved = db.store.get('blocks', child.id);
    assert.equal(moved.data.use, '[[speedwagon-anti-vampire-programme-2hx8c5.icv]]');
    assert.deepEqual(moved.data.fields, { FormalName: "Dio's Diabolical Deeds Division", Position: '~~Vampire Containment Specialist~~ Ultimate Evil Scheme Coordinator', Location: 'Tokyo' });
    assert.equal(moved.data.content.length, 3);
});

test('push: a base used by page entries becomes blocks written in those pages, references refreshed', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = db.store.get('pages', 'default-en-3fr8ws');
    await db.store.update('pages', page.id, { yaml: refreshReferencesSource(db.store, page).yaml }, { rev: page.rev });
    await push(db.store, 'joseph-joestar-4k7m2q');
    const entry = db.store.get('pages', 'default-en-3fr8ws').data.sections[0].blocks[0];
    assert.equal(entry.type, 'profile');
    assert.equal(entry.use, undefined);
    assert.equal(entry.fields.Mobile, null, 'the entry\'s override of the field still wins');
    const references = db.store.get('pages', 'default-en-3fr8ws').data.references;
    assert.equal(references['[[joseph-joestar-4k7m2q.icv]]'], undefined, 'no copy of the deleted block');
    assert.deepEqual(refreshReferencesSource(db.store, db.store.get('pages', 'default-en-3fr8ws')).data.references, references);
});

test('push: an empty content showed the pushed block\'s, so it is filled in', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const child = await db.store.create('blocks', {
        yaml: 'title: Parody, Tokyo\nuse: "[[speedwagon-parody-5mz1rk.icv]]"\ncontent:\nfields:\n  Location: Tokyo\n',
    }, { idHint: 'Parody, Tokyo' });
    const page = db.store.get('pages', 'parody-en-7xn4dq');
    await db.store.update('pages', page.id, {
        yaml: page.yaml.replace('      - use: "[[speedwagon-parody-5mz1rk.icv]]"', '      - use: "[[speedwagon-parody-5mz1rk.icv]]"\n        content:'),
    }, { rev: page.rev });
    await push(db.store, 'speedwagon-parody-5mz1rk');
    assert.equal(db.store.get('blocks', child.id).data.content.length, 3, 'the variant gets the pushed block\'s content, not the base\'s');
    assert.equal(db.store.get('pages', 'parody-en-7xn4dq').data.sections[1].blocks[0].content.length, 3, 'so does the page entry');
});

test('push: a block that only renders from a reference copy is refused', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const orphan = await db.store.create('blocks', { yaml: 'title: Orphan\nuse: "[[gone.icv]]"\n' }, { id: 'orphan' });
    await db.store.create('blocks', { yaml: 'use: "[[orphan.icv]]"\ncontent: [x]\n' }, { idHint: 'child' });
    assert.throws(() => planPushBlock(db.store, orphan), { status: 400, message: /needs "orphan" to resolve from the database[^]*"gone"/ });
});

test('push: a block nothing uses is refused', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const lone = await db.store.create('blocks', { yaml: 'type: skill\ncontent: [a]\n' }, { idHint: 'lone' });
    assert.throws(() => planPushBlock(db.store, lone), /nothing uses/);
});
