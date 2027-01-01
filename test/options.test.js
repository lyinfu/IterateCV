import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layered, pageOptions, passedDown, themeOf } from '../src/app/lib/options.js';

test('options: the innermost scope that has a key wins, key by key under icv too', () => {
    assert.deepEqual(layered({ icv: { sort: 'date', compact: true }, accent: 'red' }, { icv: { sort: '-EndDate' } }),
        { icv: { sort: '-EndDate', compact: true }, accent: 'red' });
    assert.deepEqual(layered({ icv: { compact: true } }, { icv: { compact: null } }), { icv: { compact: null } }, 'a key that is empty is still a hit');
    assert.deepEqual(layered({ icv: { sort: ['A', 'B'] }, box: { a: 1 } }, { icv: { sort: ['C'] }, box: { b: 2 } }),
        { icv: { sort: ['C'] }, box: { b: 2 } }, 'values replace the parent\'s whole');
    assert.deepEqual(layered(undefined, 'odd', { icv: 'odd' }), { icv: {} }, 'options that are not mappings count as none');
});

test('options: a scope passes everything down but the keys marked local', () => {
    assert.deepEqual(passedDown({ icv: { class: 'wide', compact: true }, band: 1, accent: 'red' }, { app: ['class'], own: ['band'] }),
        { icv: { compact: true }, accent: 'red' });
});

test('options: sections inherit from the page, and defaults apply in every scope', () => {
    const page = {
        options: { icv: { theme: 'modern', sort: '-EndDate', compact: true, class: 'page-wide' }, accent: 'red' },
        sections: [{}, { options: { icv: { sort: false, compact: null } } }, { options: { icv: { class: 'two-col' }, accent: 'blue' } }],
    };
    const options = pageOptions(page, { defaults: { icv: { sort: 'date', class: 'plain' }, size: 'a4' }, local: { app: ['class'] } });
    assert.deepEqual(options.page, { icv: { sort: '-EndDate', class: 'page-wide', theme: 'modern', compact: true }, size: 'a4', accent: 'red' });
    const [bare, own, styled] = page.sections.map(options.section);
    assert.deepEqual(bare, { icv: { sort: '-EndDate', class: 'plain', theme: 'modern', compact: true }, size: 'a4', accent: 'red' },
        'a local key falls back to the default, not the page\'s');
    assert.deepEqual(own.icv, { sort: false, class: 'plain', theme: 'modern', compact: null });
    assert.deepEqual([styled.icv.class, styled.accent], ['two-col', 'blue']);
});

test('options: the theme is the page\'s, else the page type\'s', () => {
    assert.equal(themeOf({ options: { icv: { theme: 'modern' } } }, { icv: { theme: 'default' } }), 'modern');
    assert.equal(themeOf({ options: { icv: { theme: null } } }, { icv: { theme: 'default' } }), 'default');
    assert.equal(themeOf({}, {}), undefined);
});
