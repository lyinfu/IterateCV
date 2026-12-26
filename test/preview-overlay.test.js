import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import vm from 'node:vm';

// A classic script, as the preview's frames load it.
const source = await fsp.readFile(new URL('../src/app/preview-overlay.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context);
const { markerOf, selectorFor } = context.previewOverlay;
const plain = value => JSON.parse(JSON.stringify(value));

test('overlay: a marked element says where it came from', () => {
    assert.deepEqual(plain(markerOf({ dataset: { id: 'a', entry: '2:1' } })), { id: 'a', entry: '2:1' });
    assert.deepEqual(plain(markerOf({ dataset: { entry: '2:2' } })), { entry: '2:2' }, 'a block written in the page has no id');
});

test('overlay: a marker is found by its place in the page first, as two entries may use one block', () => {
    assert.equal(selectorFor({ id: 'a', entry: '2:1' }), '[data-entry="2:1"]');
    assert.equal(selectorFor({ id: 'a' }), '[data-id="a"]');
    assert.equal(selectorFor({ id: 'say "hi"\\' }), '[data-id="say \\"hi\\"\\\\"]');
    assert.equal(selectorFor({}), null);
    assert.equal(selectorFor(null), null);
});
