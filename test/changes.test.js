import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules, tempDb } from './helpers.js';
import { diffLines, foldUnchanged, sideBySide } from '../src/app/lib/line-diff.js';
import { applyChanges, createChange, deleteChange, updateChange } from '../src/app/lib/changes.js';
import { planRefreshReferences } from '../src/app/lib/port.js';

const { review } = await loadAppModules();
const kinds = lines => lines.map(l => (l.kind === 'skipped' ? `…${l.count}` : `${SIGN[l.kind]}${l.text}`));
const SIGN = { same: ' ', added: '+', removed: '-' };

test('line diff: lines in order, removals before additions, numbered in each text', () => {
    const lines = diffLines('a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n');
    assert.deepEqual(kinds(lines), [' a', '-b', '+B', ' c', ' d', '+e']);
    assert.deepEqual(lines.map(l => [l.before, l.after]), [[1, 1], [2, null], [null, 2], [3, 3], [4, 4], [null, 5]]);
    assert.deepEqual(kinds(diffLines('', 'x')), ['+x'], 'a new file is all added');
    assert.deepEqual(kinds(diffLines('x\r\ny', 'x\ny\n')), [' x', ' y'], 'line endings and a final newline do not count');
    assert.deepEqual(kinds(diffLines('k: 1\nm: 2\nk: 1', 'm: 2\nk: 1\nn: 3')), ['-k: 1', ' m: 2', ' k: 1', '+n: 3'], 'repeated lines match their best place');
});

test('line diff: long unchanged runs fold, keeping context around changes', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    const after = before.replace('l10', 'L10');
    assert.deepEqual(kinds(foldUnchanged(diffLines(before, after), 2)), ['…8', ' l8', ' l9', '-l10', '+L10', ' l11', ' l12', '…7']);
    assert.deepEqual(kinds(foldUnchanged(diffLines('a\nb\nc', 'a\nb\nC'), 1)), [' a', ' b', '-c', '+C'], 'a single line is shown, not folded');
});

test('line diff: side by side, changed lines are paired in order, unchanged ones face each other', () => {
    const rows = sideBySide(foldUnchanged(diffLines('a\nb\nc\nd', 'a\nB\nB2\nd'), 1));
    const show = line => (line ? `${line.text}@${line.before ?? line.after}` : '·');
    assert.deepEqual(rows.map(r => (r.kind === 'skipped' ? `…${r.count}` : `${show(r.before)} | ${show(r.after)}`)), [
        'a@1 | a@1',
        'b@2 | B@2',
        'c@3 | B2@3',
        'd@4 | d@4',
    ]);
    const longer = sideBySide(diffLines('x', 'y\nz'));
    assert.deepEqual(longer.map(r => [r.before?.text ?? null, r.after?.text ?? null]), [['x', 'y'], [null, 'z']]);
});

test('changes: applied in a safe order, or not at all when a file changed since planning', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const { store } = db;
    const variant = store.get('blocks', 'speedwagon-parody-5mz1rk');
    const page = store.get('pages', 'parody-en-7xn4dq');
    const created = createChange(store, 'blocks', 'title: Brand New\ntype: skill\n', { fallback: 'skill' });
    assert.match(created.id, /^brand-new-[0-9a-z]{6}$/);
    assert.equal(created.title, 'Brand New');
    const changes = [
        deleteChange(variant),
        updateChange(page, page.yaml.replace('speedwagon-parody-5mz1rk', created.id)),
        created,
    ];

    const stale = [{ ...changes[1], rev: 'not-the-rev' }, changes[2]];
    await assert.rejects(applyChanges(store, stale), { status: 409 });
    assert.equal(store.get('blocks', created.id), null, 'nothing is written when one file is stale');
    await assert.rejects(applyChanges(store, [changes[1], changes[1]]), /changed twice/);

    const applied = await applyChanges(store, changes);
    assert.deepEqual(applied.map(a => a.op), ['create', 'update', 'delete']);
    assert.equal(store.get('blocks', created.id).data.title, 'Brand New');
    assert.match(store.get('pages', 'parody-en-7xn4dq').yaml, new RegExp(created.id));
    assert.equal(store.get('blocks', 'speedwagon-parody-5mz1rk'), null);
    await assert.rejects(applyChanges(store, [created]), { status: 409 }, 'a planned id that was taken meanwhile is refused');
});

test('refresh references: a plan with the page\'s new references, empty once they are current', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = db.store.get('pages', 'parody-en-7xn4dq');
    const plan = planRefreshReferences(db.store, page);
    assert.equal(plan.changes.length, 1);
    assert.equal(plan.changes[0].op, 'update');
    assert.equal(plan.changes[0].before, page.yaml);
    assert.match(plan.changes[0].yaml, /\nreferences:\n[^]*\n {2}"\[\[speedwagon-parody-5mz1rk\.yml\]\]":/);
    assert.equal(db.store.get('pages', 'parody-en-7xn4dq').rev, page.rev, 'planning writes nothing');

    await applyChanges(db.store, plan.changes);
    assert.deepEqual(planRefreshReferences(db.store, db.store.get('pages', 'parody-en-7xn4dq')).changes, []);
});

test('review: a summary of the change set, and each change as a diff', () => {
    const changes = [
        { op: 'create', yaml: 'a: 1' },
        { op: 'update', before: 'a: 1', yaml: 'a: 2' },
        { op: 'update', before: 'b: 1', yaml: 'b: 2' },
    ];
    assert.equal(review.changeSummary(changes), '1 new, 2 changed');
    assert.deepEqual(kinds(review.changeDiff(changes[0])), ['+a: 1']);
    assert.deepEqual(kinds(review.changeDiff({ op: 'delete', before: 'a: 1' })), ['-a: 1']);
    assert.deepEqual(kinds(review.changeDiff(changes[1])), ['-a: 1', '+a: 2']);
    const set = ops => ops.map(op => ({ op }));
    assert.equal(review.usesTwoColumns(set(['create', 'create'])), false, 'only new files: one column');
    assert.equal(review.usesTwoColumns(set(['delete'])), false, 'only deleted files: one column');
    assert.equal(review.usesTwoColumns(set(['update'])), true);
    assert.equal(review.usesTwoColumns(set(['create', 'update'])), true, 'a new file beside a changed one reads as after');
    assert.equal(review.usesTwoColumns(set(['create', 'delete'])), true);
});
