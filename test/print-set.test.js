import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printSetHtml } from '../src/app/lib/print-set.js';

test('printSetHtml: titles are text, and the members cannot end their script element', () => {
    const html = printSetHtml([{ id: 'a-1', title: '</script><b>Bold</b> & "quoted"' }], 'n0nce');
    assert.match(html, /<title>Print set: &lt;\/script&gt;&lt;b&gt;Bold&lt;\/b&gt; &amp; &quot;quoted&quot;<\/title>/);
    const json = /<script type="application\/json" id="print-set-members">(.*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(json, /</);
    assert.deepEqual(JSON.parse(json), [{ id: 'a-1', title: '</script><b>Bold</b> & "quoted"' }]);
    assert.match(html, /<script nonce="n0nce" src="\/print-set-page\.js" defer><\/script>/);
});
