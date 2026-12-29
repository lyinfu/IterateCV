import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDb } from './helpers.js';
import { applyChanges } from '../src/app/lib/changes.js';
import { replaceTopLevelKey, withReferences } from '../src/app/lib/port.js';
import { parseYaml } from '../src/app/lib/record.js';
import { renderPage } from '../src/app/lib/render.js';
import { planUnlinkBlocks } from '../src/app/lib/unlink.js';

const PAGE = 'default-en-3fr8ws';
// Stored blocks carry their id in the HTML; blocks written in the page do not.
const rendered = (db, id) => renderPage(db.ctx, id).html.replace(/ data-id="[^"]*"/g, '');

async function withCopies(db, id) {
    const page = db.store.get('pages', id);
    const { data } = withReferences(db.store, page.data);
    await db.store.update('pages', id, { yaml: replaceTopLevelKey(page.yaml, 'references', data.references) }, { rev: page.rev });
}

test('unlink: every entry that uses a block holds it, overrides on top, and the page renders the same', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    const before = db.store.get('pages', PAGE);
    const html = rendered(db, PAGE);
    const plan = planUnlinkBlocks(db.store, before);
    assert.equal(plan.changes.length, 1);
    assert.match(plan.notes[0], /^Writes 11 blocks into 11 entries/);
    const after = parseYaml(plan.changes[0].yaml);
    const entries = after.sections.flatMap(s => s.blocks);
    assert.ok(entries.every(e => e.use === undefined), 'nothing links any more');
    const beforeEntries = before.data.sections.flatMap(s => s.blocks);
    beforeEntries.forEach((entry, i) => {
        assert.equal(entries[i].remarks, entry.remarks, 'entries keep their remarks');
        for (const [field, value] of Object.entries(entry.fields ?? {})) {
            assert.deepEqual(entries[i].fields[field], value, 'overrides win');
        }
    });
    assert.deepEqual(after.metadata, before.data.metadata);
    await applyChanges(db.store, plan.changes);
    assert.equal(rendered(db, PAGE), html);
    const again = planUnlinkBlocks(db.store, db.store.get('pages', PAGE));
    assert.deepEqual(again.changes, []);
    assert.match(again.notes[0], /uses no blocks/);
});

test('unlink: references go, or stay for entries whose block is missing and has no copy', async t => {
    const db = await tempDb();
    t.after(() => db.cleanup());
    await withCopies(db, PAGE);
    const plan = planUnlinkBlocks(db.store, db.store.get('pages', PAGE));
    assert.equal(parseYaml(plan.changes[0].yaml).references, undefined);
    assert.match(plan.notes.join(' '), /references are removed/);

    // A block missing from the database is written from the page's copy.
    const page = db.store.get('pages', PAGE);
    const statement = db.store.get('blocks', 'statement-9tq3vx');
    await db.store.remove('blocks', statement.id, { rev: statement.rev });
    const fromCopy = planUnlinkBlocks(db.store, page);
    assert.match(fromCopy.warnings.join(' '), /written from the page's copy/);
    assert.ok(parseYaml(fromCopy.changes[0].yaml).sections.flatMap(s => s.blocks).every(e => e.use === undefined));

    // Without a copy, the entry stays linked.
    const { references, ...withoutCopy } = page.data;
    const bare = { ...page, data: withoutCopy };
    const linked = planUnlinkBlocks(db.store, bare);
    assert.match(linked.warnings.join(' '), /no copy, so its entry stays linked/);
    assert.equal(parseYaml(linked.changes[0].yaml).sections.flatMap(s => s.blocks).filter(e => e.use).length, 1);
});
