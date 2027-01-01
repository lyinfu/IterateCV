import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules, tempDb } from './helpers.js';
import { applyChanges } from '../src/app/lib/changes.js';
import { isExtractable, planExtractBlock } from '../src/app/lib/extract.js';
import { refreshReferencesSource } from '../src/app/lib/port.js';
import { dumpYaml } from '../src/app/lib/record.js';
import { Resolver } from '../src/app/lib/resolve.js';
import { replaceEntryLines, spliceEntryKey } from '../src/app/lib/section-lines.js';
import { spliceTopLevelKey } from '../src/app/lib/top-level-key.js';

const { builder } = await loadAppModules();
const PARODY = 'parody-en-7xn4dq';

/** What an entry renders: its resolved block, without where it came from or the title that names the new block. */
function rendered(store, pageId, section, entry) {
    const page = store.get('pages', pageId).data;
    const { block } = new Resolver(store).entry(page.sections[section].blocks[entry], page, []);
    const { id, chain, title, ...data } = block;
    return data;
}

/**
 * Plans, checks that planning wrote nothing, applies, and returns the plan and
 * the new block's record. Its `metadata` is checked here and left out of `data`.
 */
async function extract(store, pageId, place) {
    const before = store.get('pages', pageId);
    const plan = planExtractBlock(store, before, place);
    assert.equal(store.get('pages', pageId).rev, before.rev, 'planning writes nothing');
    assert.deepEqual(plan.changes.map(c => c.op), ['create', 'update']);
    await applyChanges(store, plan.changes);
    const { metadata, ...data } = store.get('blocks', plan.changes[0].id).data;
    assert.match(metadata.created, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'a new block gets its own created time');
    return { plan, block: { ...store.get('blocks', plan.changes[0].id), data } };
}

/** Adds an entry at the end of the parody page's last section, which only `metadata` follows, leaving the rest as written. */
async function withEntry(db, entry) {
    const page = db.store.get('pages', PARODY);
    const lines = dumpYaml([entry]).replace(/\s+$/, '').split('\n').map(line => `      ${line}`);
    const [sections, metadata] = page.yaml.split(/^(?=metadata:)/m);
    await db.store.update('pages', PARODY, { yaml: `${sections.replace(/\s+$/, '')}\n${lines.join('\n')}\n${metadata}` }, { rev: page.rev });
    return { section: 1, entry: page.data.sections[1].blocks.length };
}

test('extract: overrides of a variant become a sibling variant, with the variant\'s own fields copied', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const place = await withEntry(db, { use: '[[speedwagon-parody-5mz1rk.icv]]', remarks: 'Kept on the entry', fields: { Location: 'Tokyo' } });
    const expected = rendered(db.store, PARODY, place.section, place.entry);

    const { plan, block } = await extract(db.store, PARODY, { ...place, title: 'Speedwagon in Tokyo' });
    assert.match(block.id, /^speedwagon-in-tokyo-[0-9a-z]{6}$/);
    assert.deepEqual(Object.keys(block.data), ['title', 'use', 'fields', 'content'], 'written in reading order');
    assert.equal(block.data.use, '[[speedwagon-anti-vampire-programme-2hx8c5.icv]]', 'it shares the variant\'s base');
    assert.deepEqual(block.data.fields, { FormalName: "Dio's Diabolical Deeds Division", Position: '~~Vampire Containment Specialist~~ Ultimate Evil Scheme Coordinator', Location: 'Tokyo' });
    assert.deepEqual(plan.notes, ['Copied from “Speedwagon (parody)”, and no longer following it: fields.FormalName, fields.Position, content.']);
    assert.deepEqual(db.store.get('pages', PARODY).data.sections[place.section].blocks[place.entry],
        { use: `[[${block.id}.icv]]`, remarks: 'Kept on the entry' });
    assert.deepEqual(rendered(db.store, PARODY, place.section, place.entry), expected, 'the page renders as before');
    assert.match(db.store.get('pages', PARODY).yaml, /\n {10}- "This page overrides the content for itself only"\n/, 'other entries stay as written');
});

test('extract: an empty content shows the variant\'s through, as before', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const place = await withEntry(db, { use: '[[speedwagon-parody-5mz1rk.icv]]', content: null, fields: { Location: 'Tokyo' } });
    const expected = rendered(db.store, PARODY, place.section, place.entry);
    const { plan, block } = await extract(db.store, PARODY, { ...place, title: 'Speedwagon in Tokyo' });
    assert.equal(block.data.content.length, 3, 'the variant\'s content is copied, not left empty for the base\'s to show');
    assert.match(plan.notes[0], /: fields\.FormalName, fields\.Position, content\.$/, 'and listed as copied');
    assert.deepEqual(rendered(db.store, PARODY, place.section, place.entry), expected);
});

test('extract: a block that only renders from a reference copy is refused', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.store.create('blocks', { yaml: 'title: Orphan\nuse: "[[gone.icv]]"\n' }, { id: 'orphan' });
    const place = await withEntry(db, { use: '[[orphan.icv]]', content: ['x'] });
    assert.throws(() => planExtractBlock(db.store, db.store.get('pages', PARODY), place), { status: 400, message: /needs "orphan" to resolve from the database[^]*"gone"/ });
});

test('extract: under the variant instead, only the overrides are kept', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    // The parody page overrides the content of Stardust (leadership).
    const place = { section: 1, entry: 1 };
    const expected = rendered(db.store, PARODY, place.section, place.entry);
    const { plan, block } = await extract(db.store, PARODY, { ...place, placement: 'variant' });
    assert.equal(block.data.title, 'Stardust (leadership) (Joseph Joestar — Parody (EN))', 'a suggested name when none is given');
    assert.deepEqual(block.data, { title: block.data.title, use: '[[stardust-leadership-3nv6ty.icv]]', content: ['This page overrides the content for itself only'] });
    assert.deepEqual(plan.notes, []);
    assert.deepEqual(rendered(db.store, PARODY, place.section, place.entry), expected);
});

test('extract: overrides of a base become a variant of it; a block written in the page becomes a base', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = 'default-en-3fr8ws';
    const profile = { section: 0, entry: 0 };
    const inline = { section: 2, entry: 2 };
    const expected = [rendered(db.store, page, profile.section, profile.entry), rendered(db.store, page, inline.section, inline.entry)];

    const variant = await extract(db.store, page, { ...profile, title: 'Joseph, no phone' });
    assert.deepEqual(variant.block.data, { title: 'Joseph, no phone', use: '[[joseph-joestar-4k7m2q.icv]]', fields: { Mobile: null } });

    const base = await extract(db.store, page, { ...inline, title: 'Another Company' });
    assert.equal(base.block.data.type, 'employment');
    assert.equal(base.block.data.use, undefined);
    assert.equal(base.block.data.remarks, undefined, 'the entry keeps its remarks');
    assert.equal(db.store.get('pages', page).data.sections[2].blocks[2].remarks, 'Written in the page rather than kept as a block.');
    assert.deepEqual([rendered(db.store, page, profile.section, profile.entry), rendered(db.store, page, inline.section, inline.entry)], expected);
});

test('extract: a page with references gets a copy of the new block', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = db.store.get('pages', PARODY);
    await db.store.update('pages', PARODY, { yaml: refreshReferencesSource(db.store, page).yaml }, { rev: page.rev });
    const { block } = await extract(db.store, PARODY, { section: 1, entry: 1, title: 'Stardust, short' });
    const references = db.store.get('pages', PARODY).data.references;
    assert.ok(references[`[[${block.id}.icv]]`], 'the new block has a copy');
    assert.equal(references['[[stardust-leadership-3nv6ty.icv]]'], undefined, 'the block no longer used has none');
    assert.deepEqual(refreshReferencesSource(db.store, db.store.get('pages', PARODY)).data.references, references, 'the copies are current');
});

test('extract: entries with nothing of their own are refused', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = db.store.get('pages', PARODY);
    assert.throws(() => planExtractBlock(db.store, page, { section: 1, entry: 0 }), /nothing of its own/);
    assert.throws(() => planExtractBlock(db.store, page, { section: 1, entry: 9 }), /no entry 10 in section 2/);
    assert.throws(() => planExtractBlock(db.store, page, { section: 1, entry: 1, placement: 'elsewhere' }), /placement/);
    const missing = await withEntry(db, { use: '[[gone.icv]]', content: ['x'] });
    assert.throws(() => planExtractBlock(db.store, db.store.get('pages', PARODY), missing), /not a block in the database/);
});

test('extract: the builder offers it for the same entries as the server', () => {
    const entries = [
        { use: '[[a.icv]]' }, { use: '[[a.icv]]', remarks: 'r' }, { use: '[[a.icv]]', content: [] },
        { use: '[[a.icv]]', title: 'T' }, { type: 'skill' }, { raw: 'x' }, 'text', null,
    ];
    assert.deepEqual(entries.map(builder.isExtractable), entries.map(isExtractable));
    assert.deepEqual(entries.map(isExtractable), [false, false, true, true, true, false, false, false]);
});

test('extract: only the entry\'s lines are replaced, comments around them kept', () => {
    const text = 'sections:\n  - blocks:\n      # first\n      - use: "[[a]]"\n        content: ["x"]\n      # before b\n      - use: "[[b]]"\n';
    assert.equal(replaceEntryLines(text, 0, 0, ['- use: "[[n]]"']),
        'sections:\n  - blocks:\n      # first\n      - use: "[[n]]"\n      # before b\n      - use: "[[b]]"\n');
    assert.equal(replaceEntryLines(text, 0, 1, ['- use: "[[n]]"', '  remarks: r']),
        'sections:\n  - blocks:\n      # first\n      - use: "[[a]]"\n        content: ["x"]\n      # before b\n      - use: "[[n]]"\n        remarks: r\n');
    assert.equal(replaceEntryLines('sections:\n  - blocks: [{use: "[[a]]", content: []}]\n', 0, 0, ['- use: x']), null, 'a flow-style list cannot be spliced');
});

test('section lines: one key of an entry is replaced, removed or added, every other line kept', () => {
    const text = 'sections:\n  - blocks:\n      - use: "[[a]]" # a\n        content:\n          - x\n        # about fields\n        fields:\n          A: 1\n      - use: "[[b]]"\n        # last\n';
    assert.equal(spliceEntryKey(text, 0, 0, 'content', ['content:', '  - y']),
        'sections:\n  - blocks:\n      - use: "[[a]]" # a\n        content:\n          - y\n        # about fields\n        fields:\n          A: 1\n      - use: "[[b]]"\n        # last\n');
    assert.equal(spliceEntryKey(text, 0, 0, 'content', []),
        'sections:\n  - blocks:\n      - use: "[[a]]" # a\n        # about fields\n        fields:\n          A: 1\n      - use: "[[b]]"\n        # last\n');
    assert.equal(spliceEntryKey(text, 0, 1, 'content', ['content:', '  - z']),
        'sections:\n  - blocks:\n      - use: "[[a]]" # a\n        content:\n          - x\n        # about fields\n        fields:\n          A: 1\n      - use: "[[b]]"\n        content:\n          - z\n        # last\n');
    assert.equal(spliceEntryKey(text, 0, 1, 'content', []), text, 'removing a missing key changes nothing');
});

test('section lines: in multi-line text, a last line starting with # is text, not a comment after the key', () => {
    const text = 'sections:\n  - blocks:\n      - use: "[[a]]"\n        fields:\n          Note: |-\n            Notes\n            # shortlisted\n        # about b\n      - use: "[[b]]"\n';
    const lines = ['fields:', '  Note: |-', '    Notes', '    # shortlisted'];
    assert.equal(spliceEntryKey(text, 0, 0, 'fields', lines), text);
});

test('section lines: a missing key goes before the first of the keys named, or at the end', () => {
    const text = 'sections:\n  - blocks:\n      - use: "[[a]]"\n        content:\n          - x\n        remarks: r\n';
    assert.equal(spliceEntryKey(text, 0, 0, 'fields', ['fields:', '  A: 1'], { before: ['content'] }),
        'sections:\n  - blocks:\n      - use: "[[a]]"\n        fields:\n          A: 1\n        content:\n          - x\n        remarks: r\n');
    assert.equal(spliceEntryKey(text, 0, 0, 'fields', ['fields: {}'], { before: ['nowhere'] }),
        'sections:\n  - blocks:\n      - use: "[[a]]"\n        content:\n          - x\n        remarks: r\n        fields: {}\n');
});

test('top-level key: a missing key goes before the first of the keys named there, with the comments above it', () => {
    const text = 'title: T\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n';
    assert.equal(spliceTopLevelKey(text, 'fields', ['fields:', '  A: 1'], { before: ['content', 'metadata'] }),
        'title: T\nfields:\n  A: 1\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n');
    assert.equal(spliceTopLevelKey(text, 'fields', ['fields: {}'], { before: ['metadata'] }),
        'title: T\n# about content\ncontent:\n  - x\nfields: {}\nmetadata:\n  created: "now"\n');
    assert.equal(spliceTopLevelKey('title: T\n', 'fields', ['fields: {}'], { before: ['content'] }), 'title: T\nfields: {}\n');
});

test('section lines: a sequence at the key\'s own indent belongs to it', () => {
    const text = 'sections:\n  - blocks:\n      - use: "[[a]]"\n        content:\n        - x\n        remarks: r\n';
    assert.equal(spliceEntryKey(text, 0, 0, 'content', ['content: []']),
        'sections:\n  - blocks:\n      - use: "[[a]]"\n        content: []\n        remarks: r\n');
});

test('section lines: an entry that cannot be spliced line by line', () => {
    assert.equal(spliceEntryKey('sections:\n  - blocks:\n      - {use: "[[a]]"}\n', 0, 0, 'content', ['content: []']), null, 'flow style');
    assert.equal(spliceEntryKey('sections:\n  - blocks:\n      - content: [x]\n        use: "[[a]]"\n', 0, 0, 'content', []), null, 'the key on the first line');
    assert.equal(spliceEntryKey('sections:\n  - blocks:\n      - use: "[[a]]"\n', 0, 3, 'content', []), null, 'no such entry');
});
