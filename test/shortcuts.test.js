import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keysLabel, matchesKeys, parseKeys } from '../src/app/shortcuts.js';

const press = (key, props = {}) => ({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...props });
const mac = { mac: true };
const pc = { mac: false };

test('shortcuts: Mod is Cmd on a Mac and Ctrl elsewhere', () => {
    assert.equal(matchesKeys(press('s', { metaKey: true }), 'Mod+S', mac), true);
    assert.equal(matchesKeys(press('s', { ctrlKey: true }), 'Mod+S', mac), false, 'Ctrl on a Mac is Ctrl');
    assert.equal(matchesKeys(press('s', { ctrlKey: true }), 'Mod+S', pc), true);
    assert.equal(matchesKeys(press('s', { metaKey: true }), 'Mod+S', pc), false, 'the Windows key is no Mod');
});

test('shortcuts: no other modifier may be held', () => {
    assert.equal(matchesKeys(press('s', { metaKey: true, shiftKey: true }), 'Mod+S', mac), false);
    assert.equal(matchesKeys(press('S', { metaKey: true, shiftKey: true }), 'Mod+Shift+S', mac), true);
    assert.equal(matchesKeys(press('ArrowUp', { altKey: true }), 'Alt+ArrowUp', mac), true);
    assert.equal(matchesKeys(press('ArrowUp'), 'Alt+ArrowUp', mac), false);
});

test('shortcuts: letters are found by where they are, whatever the layout or Option gives', () => {
    assert.equal(matchesKeys({ ...press('s', { metaKey: true }), key: 'ы' }, 'Mod+S', mac), true, 'a Russian layout');
    assert.equal(matchesKeys({ ...press('s', { altKey: true }), key: 'ß' }, 'Alt+S', mac), true, 'Option+S on a Mac');
});

test('shortcuts: shown as the platform writes them', () => {
    assert.equal(keysLabel('Mod+S', mac), '⌘S');
    assert.equal(keysLabel('Mod+S', pc), 'Ctrl+S');
    assert.equal(keysLabel('Alt+Shift+ArrowDown', mac), '⌥⇧↓');
    assert.equal(keysLabel('Alt+ArrowUp', pc), 'Alt+↑');
});

test('shortcuts: keys it cannot read are an error', () => {
    assert.throws(() => parseKeys('Hyper+S'), /Cannot read the keys "Hyper\+S"/);
    assert.throws(() => parseKeys('Mod+'), /Cannot read/);
});
