import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { writer } = await loadAppModules();

test('writer: the app loads the view', () => {
    assert.equal(typeof writer.mountWriter, 'function');
});

test('writer: typing rewrites only content, and only when it changed', () => {
    const text = 'title: T\ncontent:\n  - a\n# kept\n';
    assert.equal(writer.yamlAfterTyping(text, '- a\n\n- '), null, 'blank lines and empty bullets change nothing');
    assert.equal(writer.yamlAfterTyping(text, '- a\n- b'), 'title: T\ncontent:\n  - a\n  - b\n# kept\n');
    assert.equal(writer.yamlAfterTyping('title: [unclosed\n', '- a'), null, 'unreadable YAML is never edited');
});

test('writer: inherited bullets it cannot show are copied as they are', () => {
    const deep = [{ H: [{ deeper: ['x'] }] }];
    const unshowable = writer.inheritedView({ title: 'Base', content: deep });
    assert.equal(unshowable.markdown, '');
    assert.match(unshowable.message, /cannot show/);
    assert.deepEqual(unshowable.copy, deep);
    const empty = writer.inheritedView({ title: 'Base', content: [] });
    assert.match(empty.message, /has none yet/);
    assert.deepEqual(empty.copy, []);
    const plain = writer.inheritedView({ title: 'Base', content: ['a', 2] });
    assert.equal(plain.markdown, '- a\n- 2');
    assert.deepEqual(plain.copy, ['a', '2']);
});

test('writer: Esc then Tab leaves the textarea', () => {
    const isTabOut = writer.tabOutTracker();
    const keys = names => names.map(key => isTabOut({ key }));
    assert.deepEqual(keys(['Tab', 'Escape', 'Tab', 'Tab']), [false, false, true, false]);
    assert.deepEqual(keys(['Escape', 'Shift', 'Tab']), [false, false, true], 'Shift-Tab works too');
    assert.deepEqual(keys(['Escape', 'a', 'Tab']), [false, false, false]);
});
