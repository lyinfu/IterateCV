import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSort, sortEntries } from '../src/app/lib/sort.js';
import { renderPageData } from '../src/app/lib/render.js';
import { Resolver } from '../src/app/lib/resolve.js';
import { tempDb } from './helpers.js';

const block = (name, fields) => ({ kind: 'block', block: { type: 'employment', fields: { FormalName: name, ...fields } } });
const names = entries => entries.map(e => (e.kind === 'block' ? e.block.fields.FormalName : e.kind));
const rolesOf = () => ({ title: 'FormalName', start: 'StartDate', end: 'EndDate', date: 'EventDate' });
const sorted = (entries, sort, lang) => names(sortEntries(entries, parseSort(sort), lang, rolesOf));

const jobs = [
    block('A', { StartDate: '2019-05', EndDate: '2021' }),
    block('B', { StartDate: '2020', EndDate: 'Present' }),
    { kind: 'raw', markdown: 'text' },
    block('C', { EventDate: '2021-01-02' }),
    block('D', {}),
    block('E', { StartDate: '2019-05', EndDate: '2020-12' }),
];

test('the built-in sorts', () => {
    assert.deepEqual(sorted(jobs, 'date'), ['C', 'B', 'A', 'E', 'raw', 'D'], 'newest first; ties and undated keep the written order');
    assert.deepEqual(sorted(jobs, true), sorted(jobs, 'date'));
    assert.deepEqual(sorted(jobs, undefined), sorted(jobs, false), 'a default is the page type\'s to give');
    assert.deepEqual(sorted(jobs, null), sorted(jobs, false));
    assert.deepEqual(sorted(jobs, 'oldest'), ['A', 'E', 'B', 'C', 'raw', 'D']);
    assert.deepEqual(sorted(jobs, false), ['A', 'B', 'raw', 'C', 'D', 'E']);
    assert.deepEqual(sorted(jobs, 'none'), sorted(jobs, false));
});

test('the built-in sorts read each type\'s roles', () => {
    const rolesOf = type => ({ work: { title: 'name', start: 'startDate' }, award: { date: 'date' } })[type] ?? {};
    const entry = (type, fields) => ({ kind: 'block', block: { type, fields } });
    const entries = [
        entry('work', { name: 'A', startDate: '2019' }),
        entry('award', { name: 'B', date: '2021', startDate: '1900' }),
        entry('work', { name: 'C', startDate: '2020', StartDate: '2030' }),
    ];
    const order = sort => sortEntries(entries, parseSort(sort), 'en', rolesOf).map(e => e.block.fields.name);
    assert.deepEqual(order('date'), ['B', 'C', 'A'], 'a field outside the type\'s roles is not read');
    assert.deepEqual(order('oldest'), ['A', 'C', 'B']);
});

test('rules: fields, direction, tie-breakers, fallbacks, where missing values go', () => {
    assert.deepEqual(sorted(jobs, '-EndDate'), ['B', 'A', 'E', 'raw', 'C', 'D'], 'text such as Present is the latest');
    assert.deepEqual(sorted(jobs, 'EndDate'), ['E', 'A', 'B', 'raw', 'C', 'D'], 'missing values go last either way');
    assert.deepEqual(sorted(jobs, [{ by: 'EndDate', order: 'desc', missing: 'first' }]), ['raw', 'C', 'D', 'B', 'A', 'E']);
    assert.deepEqual(sorted(jobs, ['StartDate', '-EndDate']), ['A', 'E', 'B', 'raw', 'C', 'D'], 'the second key breaks the tie');
    assert.deepEqual(sorted(jobs, [{ by: ['EndDate', 'EventDate'], order: 'desc' }]), ['B', 'C', 'A', 'E', 'raw', 'D'], 'the first field with a value');
    assert.deepEqual(sorted(jobs, '-FormalName'), ['E', 'D', 'C', 'B', 'A', 'raw']);
});

test('rules: numbers, text in the page language, lists', () => {
    const items = [
        block('Item 10', { Priority: 2 }), block('Item 9', { Priority: '10' }), block('Item 1', { Priority: [1, 5] }),
    ];
    assert.deepEqual(sorted(items, 'Priority'), ['Item 1', 'Item 10', 'Item 9'], 'numbers compare as numbers; a list by its first value');
    assert.deepEqual(sorted(items, 'FormalName'), ['Item 1', 'Item 9', 'Item 10'], 'numbers in text in numeric order');
    const zh = [block('张三', {}), block('李四', {}), block('王五', {})];
    assert.deepEqual(sorted(zh, 'FormalName', 'zh'), ['李四', '王五', '张三'], 'Chinese in pinyin order');
});

test('bad rules are errors', () => {
    for (const [sort, message] of [
        ['-', /names no field/],
        [[], /empty list/],
        [{ by: 'X', order: 'down' }, /order "down"/],
        [{ by: 'X', missing: 'middle' }, /missing "middle"/],
        [{ field: 'X' }, /unknown key "field"/],
        [{ by: [] }, /"by" must be/],
        [42, /not a field name/],
    ]) {
        assert.throws(() => parseSort(sort), message, JSON.stringify(sort));
    }
});

test('a page sorted by a rule, and a page with a bad rule', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const ctx = { ...db.ctx, resolver: new Resolver(db.store) };
    const render = data => renderPageData(ctx, 'test', data);
    const page = sort => ({
        type: '_cv',
        sections: [{
            options: { icv: { sort } },
            blocks: [
                { type: 'employment', fields: { FormalName: 'Ongoing Corp', StartDate: '1990' } }, // ongoing: no EndDate
                { type: 'employment', fields: { FormalName: 'Ended Corp', StartDate: '2020', EndDate: '2021' } },
            ],
        }],
    });
    const byEnd = render(page([{ by: 'EndDate', order: 'desc', missing: 'first' }]));
    assert.deepEqual(byEnd.warnings, []);
    assert.ok(byEnd.html.indexOf('Ongoing Corp') < byEnd.html.indexOf('Ended Corp'));
    const byDate = render(page(true));
    assert.ok(byDate.html.indexOf('Ended Corp') < byDate.html.indexOf('Ongoing Corp'));

    const bad = render(page({ by: 'EndDate', order: 'down' }));
    assert.ok(bad.html.indexOf('Ongoing Corp') < bad.html.indexOf('Ended Corp'), 'the written order');
    assert.ok(bad.warnings.some(w => /order "down" is not asc or desc; keeping the written order/.test(w)), bad.warnings.join('\n'));
});
