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

test('writer: typing in a page entry rewrites only its content', () => {
    const page = 'title: P\nsections:\n  - title: S # kept\n    blocks:\n      - use: "[[a]]"\n        meta:\n          A: 1\n      - type: skill\n        content:\n          - x\n';
    const first = writer.entryContent(0, 0);
    assert.equal(writer.yamlAfterTyping(page, '- a\n- b', first),
        'title: P\nsections:\n  - title: S # kept\n    blocks:\n      - use: "[[a]]"\n        meta:\n          A: 1\n        content:\n          - a\n          - b\n      - type: skill\n        content:\n          - x\n');
    assert.equal(writer.yamlAfterTyping(page, '- x\n', writer.entryContent(0, 1)), null, 'unchanged bullets');
    assert.equal(first.write(first.write(page, ['a']), undefined), page, 'Use inherited takes the override out again');
});

test('writer: an entry whose lines cannot be spliced is still written correctly', () => {
    const page = 'sections:\n  - blocks:\n      - content: [x]\n        use: "[[a]]" # a\n';
    const written = writer.entryContent(0, 0).write(page, ['y']);
    assert.equal(written, 'sections:\n  - blocks:\n      - content:\n          - "y"\n        use: "[[a]]"\n');
});

test('writer: entries without bullets to write say why', () => {
    const page = 'sections:\n  - blocks:\n      - raw: "*x*"\n      - text\n';
    assert.match(writer.entryContent(0, 0).read(page).problem, /raw Markdown/);
    assert.match(writer.entryContent(0, 1).read(page).problem, /not a mapping/);
    assert.match(writer.entryContent(0, 2).read(page).problem, /no longer on the page/);
    assert.match(writer.entryContent(0, 0).read('sections: [\n').problem, /cannot be read/);
    assert.match(writer.inheritedView({ title: 'Base', content: ['a'] }, writer.entryContent(0, 0)).message, /bullets for this page only/);
});
