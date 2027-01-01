import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { shortcuts: { keysLabel, matchesKeys, parseKeys } } = await loadAppModules();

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

test('shortcuts: a letter is the one typed, or where it is when no plain letter is typed', () => {
    assert.equal(matchesKeys({ ...press('s', { metaKey: true }), key: 'ы' }, 'Mod+S', mac), true, 'a Russian layout');
    assert.equal(matchesKeys({ ...press('s', { altKey: true }), key: 'ß' }, 'Alt+S', mac), true, 'Option+S on a Mac');
    assert.equal(matchesKeys({ ...press('e', { altKey: true }), key: 'Dead' }, 'Alt+E', mac), true, 'Option+E, a dead key');
    assert.equal(matchesKeys({ ...press('a', { ctrlKey: true }), code: 'KeyQ' }, 'Mod+A', pc), true, 'A on AZERTY, where Q is elsewhere');
    assert.equal(matchesKeys({ ...press('a', { ctrlKey: true }), code: 'KeyQ' }, 'Mod+Q', pc), false);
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

test('shortcuts: punctuation is what it types, as any input method types it', () => {
    const typed = (key, code, props = {}) => ({ ...press(key), code, ...props });
    for (const key of [',', '，', '、']) {
        assert.equal(matchesKeys(typed(key, 'Comma'), ',', mac), true, key);
    }
    for (const key of ['.', '．', '。']) {
        assert.equal(matchesKeys(typed(key, 'Period'), '.', mac), true, key);
    }
    assert.equal(matchesKeys(typed('Process', 'Period'), '.', mac), true, 'while an input method composes');
    assert.equal(matchesKeys(typed(',', 'KeyM'), ',', pc), true, 'on AZERTY, where comma is not on the Comma key');
    assert.equal(matchesKeys(typed(';', 'Comma'), ',', pc), false, 'and that key types something else');
});

test('shortcuts: Shift may type punctuation, but counts for letters', () => {
    assert.equal(matchesKeys({ ...press('.'), code: 'Comma', shiftKey: true }, '.', pc), true, 'Shift+; is . on AZERTY');
    assert.equal(matchesKeys({ ...press(','), code: 'Comma', metaKey: true }, ',', mac), false, 'other modifiers still count');
    assert.equal(matchesKeys(press('z', { metaKey: true, shiftKey: true }), 'Mod+Z', mac), false, 'Cmd+Shift+Z is redo');
    assert.equal(keysLabel(',', mac), ',');
});
