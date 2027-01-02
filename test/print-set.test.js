import { test } from 'node:test';
import assert from 'node:assert/strict';
import { movedMember, printSetHtml, printSetPath, withMember } from '../src/app/lib/print-set.js';

test('printSetHtml: titles are text, and the members cannot end their script element', () => {
    const html = printSetHtml([{ id: 'a-1', title: '</script><b>Bold</b> & "quoted"' }], 'n0nce');
    assert.match(html, /<title>Print set: &lt;\/script&gt;&lt;b&gt;Bold&lt;\/b&gt; &amp; &quot;quoted&quot;<\/title>/);
    const json = /<script type="application\/json" id="print-set-members">(.*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(json, /</);
    assert.deepEqual(JSON.parse(json), [{ id: 'a-1', title: '</script><b>Bold</b> & "quoted"' }]);
    assert.match(html, /<script nonce="n0nce" src="\/print-set-page\.js" defer><\/script>/);
});

test('printSetPath: the pages in order, each id as a query value', () => {
    assert.equal(printSetPath(['cv-en-1', 'cv-zh-2']), '/print-set?p=cv-en-1&p=cv-zh-2');
    assert.equal(printSetPath(['核心-3'], { print: true }), `/print-set?p=${encodeURIComponent('核心-3')}&print`);
    assert.equal(new URL(printSetPath(['a&b=c'], { print: true }), 'http://x').searchParams.getAll('p')[0], 'a&b=c');
});

test('withMember: added at a place, or at the end; a page already in the set moves there', () => {
    assert.deepEqual(withMember([], 'a'), ['a']);
    assert.deepEqual(withMember(['a', 'b'], 'c'), ['a', 'b', 'c']);
    assert.deepEqual(withMember(['a', 'b'], 'c', 0), ['c', 'a', 'b']);
    assert.deepEqual(withMember(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b'], 'dropped on the first');
    assert.deepEqual(withMember(['a', 'b', 'c'], 'a', 2), ['b', 'a', 'c'], 'dropped on the third: before it');
    assert.deepEqual(withMember(['a', 'b', 'c'], 'a', 3), ['b', 'c', 'a'], 'dropped at the end');
    assert.deepEqual(withMember(['a', 'b'], 'a'), ['b', 'a']);
});

test('movedMember: a step up or down, kept within the set', () => {
    assert.deepEqual(movedMember(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
    assert.deepEqual(movedMember(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
    assert.deepEqual(movedMember(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c']);
    assert.deepEqual(movedMember(['a', 'b', 'c'], 2, 1), ['a', 'b', 'c']);
});
