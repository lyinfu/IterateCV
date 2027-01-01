import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFilter, indexRecords } from '../src/app/lib/record-filter.js';

const pages = [
    { collection: 'pages', id: 'default-en-3fr8ws', title: 'Default (EN)', type: '_cv', lang: 'en', fields: null, uses: ['speedwagon-2hx8c5'] },
    { collection: 'pages', id: 'zh-7xn4dq', title: '简历', type: '_cv', lang: 'zh', fields: null, uses: [] },
];
const blocks = [
    { collection: 'blocks', id: 'speedwagon-2hx8c5', title: 'Speedwagon', type: 'employment', lang: 'en',
        fields: { FormalName: 'Speedwagon Anti-Vampire Programme', StartDate: '1938-03-01', EndDate: null }, uses: [] },
    { collection: 'blocks', id: 'hamon-focus-7bqd3n', title: 'Speedwagon (Hamon focus)', type: 'employment', lang: 'en',
        fields: { StartDate: '1938-03-01', EndDate: '1939' }, uses: ['speedwagon-2hx8c5'] },
    { collection: 'blocks', id: 'hamon-academy-6pf2jw', title: 'Hamon Academy', type: 'education', lang: 'en-GB',
        fields: { Tags: ['breathing', 'ripple'] }, uses: [], archived: '2026-12-29T10:00:00.000Z' },
];
const index = indexRecords({ pages, blocks, typeNameOf: item => ({ cv: 'CV', employment: 'Employment', education: 'Education' })[item.type] });
const found = text => [...pages, ...blocks].filter(item => compileFilter(text).test(item, index)).map(item => item.id);

test('record filter: words match the title or file name, all of them, in any case', () => {
    assert.deepEqual(found('hamon'), ['hamon-focus-7bqd3n', 'hamon-academy-6pf2jw']);
    assert.deepEqual(found('HAMON speedwagon'), ['hamon-focus-7bqd3n']);
    assert.deepEqual(found('6pf2jw.icv'), ['hamon-academy-6pf2jw']);
    assert.deepEqual(found('简历'), ['zh-7xn4dq']);
    assert.equal(found('').length, 5);
    assert.equal(compileFilter('  ').empty, true);
});

test('record filter: quotes, negation, OR and parentheses', () => {
    assert.deepEqual(found('"hamon academy"'), ['hamon-academy-6pf2jw']);
    assert.deepEqual(found('hamon -academy'), ['hamon-focus-7bqd3n']);
    assert.deepEqual(found('academy OR (en) -is:block'), ['default-en-3fr8ws', 'hamon-academy-6pf2jw']);
    assert.deepEqual(found('-(is:block OR lang:zh)'), ['default-en-3fr8ws']);
    assert.deepEqual(found('anti-vampire'), [], 'a hyphen inside a word is part of it');
});

test('record filter: unbalanced and unfinished terms hold nothing back', () => {
    assert.deepEqual(found('(academy'), ['hamon-academy-6pf2jw']);
    assert.deepEqual(found('academy) hamon'), ['hamon-academy-6pf2jw']);
    assert.equal(found('type:').length, 5, 'an operator with no value yet');
    assert.equal(found('-type:').length, 5, 'nor its negation');
    assert.deepEqual(found('type: OR is:page'), ['default-en-3fr8ws', 'zh-7xn4dq']);
    assert.equal(found('-').length, 5);
    assert.deepEqual(found('academy OR -'), ['hamon-academy-6pf2jw'], 'a trailing dash');
    assert.deepEqual(found('- OR academy'), ['hamon-academy-6pf2jw'], 'a dash on its own');
    assert.deepEqual(found('"hamon acad'), ['hamon-academy-6pf2jw']);
    assert.equal(found('OR').length, 5);
});

test('record filter: operators', () => {
    assert.deepEqual(found('type:employ'), ['speedwagon-2hx8c5', 'hamon-focus-7bqd3n']);
    assert.deepEqual(found('type:CV'), ['default-en-3fr8ws', 'zh-7xn4dq'], 'by name too');
    assert.deepEqual(found('lang:en is:block'), ['speedwagon-2hx8c5', 'hamon-focus-7bqd3n', 'hamon-academy-6pf2jw'], 'en-GB is en');
    assert.deepEqual(found('title:"(hamon"'), ['hamon-focus-7bqd3n']);
    assert.deepEqual(found('file:3fr8ws'), ['default-en-3fr8ws']);
    assert.deepEqual(found('uses:speedwagon'), ['default-en-3fr8ws', 'hamon-focus-7bqd3n']);
    assert.deepEqual(found('used-by:default'), ['speedwagon-2hx8c5']);
    assert.deepEqual(found('Type:Education'), ['hamon-academy-6pf2jw'], 'operator names in any case');
    assert.deepEqual(found('nope:x'), [], 'an unknown operator is a word');
});

test('record filter: is:', () => {
    assert.deepEqual(found('is:page'), ['default-en-3fr8ws', 'zh-7xn4dq']);
    assert.deepEqual(found('is:base'), ['speedwagon-2hx8c5']);
    assert.deepEqual(found('is:variant'), ['hamon-focus-7bqd3n']);
    assert.deepEqual(found('is:unused'), ['hamon-focus-7bqd3n', 'hamon-academy-6pf2jw']);
    assert.deepEqual(found('is:archived'), ['hamon-academy-6pf2jw']);
    assert.equal(compileFilter('hamon -(is:Archived)').mentions('is', 'archived'), true, 'wherever it is, in any case');
    assert.equal(compileFilter('archived').mentions('is', 'archived'), false);
    const unknown = compileFilter('is:archive');
    assert.match(unknown.problems[0], /"is:archive" is not a filter/);
    assert.deepEqual(found('is:archive'), []);
});

test('record filter: fields', () => {
    assert.deepEqual(found('[EndDate]'), ['hamon-focus-7bqd3n'], 'set, and an empty value is not');
    assert.deepEqual(found('-[EndDate] is:block'), ['speedwagon-2hx8c5', 'hamon-academy-6pf2jw']);
    assert.deepEqual(found('[enddate:]'), found('-[EndDate]'), 'an empty value, and names in any case');
    assert.deepEqual(found('[StartDate:1938-03]'), ['speedwagon-2hx8c5', 'hamon-focus-7bqd3n']);
    assert.deepEqual(found('[FormalName:"anti-vampire programme"]'), ['speedwagon-2hx8c5']);
    assert.deepEqual(found('[Tags:ripple]'), ['hamon-academy-6pf2jw'], 'any item of a list');
    assert.deepEqual(found('[Tags:"breathing ripple"]'), [], 'within one item, not across them');
});
