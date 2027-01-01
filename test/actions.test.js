import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { actions } = await loadAppModules();
const ran = [];
const registry = actions.actionRegistry([
    { id: 'copy', label: 'Copy', title: 'Copy it', keys: 'Mod+C', run: file => ran.push(['copy', file.id]) },
    { id: 'variant', label: 'New variant', title: 'A variant', when: file => file.collection === 'blocks', run: () => ran.push(['variant']) },
    { id: 'push', label: 'Push', title: 'Push it', unavailable: file => !file.used && 'Nothing uses it', run: () => ran.push(['push']) },
    { id: 'refs', label: file => (file.refs ? 'Refresh' : 'Add'), title: file => `${file.id}: references`, run: () => {} },
]);

test('actions: listed in the order asked, those that do not apply left out', () => {
    assert.deepEqual(registry.items(['push', 'variant', 'copy'], { collection: 'pages', id: 'p' }).map(i => i.id), ['push', 'copy']);
    assert.deepEqual(registry.items(['variant'], { collection: 'blocks', id: 'b' }).map(i => i.id), ['variant']);
});

test('actions: one that cannot run now is disabled, its reason as the title', () => {
    const [blocked] = registry.items(['push'], { id: 'b' });
    assert.deepEqual([blocked.disabled, blocked.title], [true, 'Nothing uses it']);
    const [free] = registry.items(['push'], { id: 'b', used: true });
    assert.deepEqual([free.disabled, free.title], [false, 'Push it']);
});

test('actions: labels and titles may follow the target, and run gets it', () => {
    const [refs] = registry.items(['refs'], { id: 'p', refs: true });
    assert.deepEqual([refs.label, refs.title], ['Refresh', 'p: references']);
    ran.length = 0;
    registry.items(['copy'], { id: 'x' })[0].run();
    assert.deepEqual(ran, [['copy', 'x']]);
});

test('actions: an unknown id is an error, not a silent gap', () => {
    assert.throws(() => registry.items(['nope'], {}), /No action "nope"/);
    assert.deepEqual(registry.ids(), ['copy', 'variant', 'push', 'refs']);
});

test('actions: their keys are listed and carried on each item', () => {
    assert.deepEqual(registry.withKeys(), [{ id: 'copy', keys: 'Mod+C' }]);
    assert.equal(registry.keysOf('copy'), 'Mod+C');
    assert.equal(registry.keysOf('push'), null);
    assert.equal(registry.items(['copy'], { id: 'x' })[0].keys, 'Mod+C');
});
