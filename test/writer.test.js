import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { writer } = await loadAppModules();
const textOf = message => message.map(part => part.text ?? part).join('');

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
    assert.match(textOf(unshowable.message), /cannot show/);
    assert.deepEqual(unshowable.copy, deep);
    const empty = writer.inheritedView({ title: 'Base', content: [] });
    assert.match(textOf(empty.message), /has none yet/);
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
    const page = 'title: P\nsections:\n  - title: S # kept\n    blocks:\n      - use: "[[a]]"\n        fields:\n          A: 1\n      - type: skill\n        content:\n          - x\n';
    const first = writer.entryContent(0, 0);
    assert.equal(writer.yamlAfterTyping(page, '- a\n- b', first),
        'title: P\nsections:\n  - title: S # kept\n    blocks:\n      - use: "[[a]]"\n        fields:\n          A: 1\n        content:\n          - a\n          - b\n      - type: skill\n        content:\n          - x\n');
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
    assert.match(textOf(writer.inheritedView({ title: 'Base', content: ['a'] }, writer.entryContent(0, 0)).message), /bullets for this page only/);
});

const outlineOf = page => writer.pageOutline(page, entry => ({ label: String(entry?.use ?? entry?.fields?.FormalName ?? 'raw') }));

test('writer: a page\'s entries are listed by section, with what each shows', () => {
    const outline = outlineOf({
        sections: [
            { blocks: [{ use: '[[a]]' }] },
            { title: 'EXPERIENCE', blocks: [{ use: '[[b]]', content: ['x'] }, { type: 'employment', fields: { FormalName: 'C' } }, { raw: '*x*' }] },
        ],
    });
    assert.deepEqual(outline.map(s => s.title), ['Section 1, untitled', 'EXPERIENCE']);
    assert.deepEqual(outline[1].entries.map(e => [e.label, e.state, e.writable]), [
        ['[[b]]', 'own bullets', true], ['C', 'in this page', true], ['raw', 'Markdown', false],
    ]);
    assert.equal(outline[0].entries[0].state, 'inherited');
});

test('writer: the entry shown follows it when entries move, and stays in place otherwise', () => {
    const page = uses => outlineOf({ sections: [{ blocks: uses.map(id => ({ use: `[[${id}]]` })) }] });
    const before = page(['a', 'b', 'c']);
    const at = (outline, selection) => {
        const e = writer.followSelection(outline, selection);
        return e && [e.si, e.bi];
    };
    const onB = { si: 0, bi: 1, key: before[0].entries[1].key };
    assert.deepEqual(at(page(['b', 'a', 'c']), onB), [0, 0], 'moved');
    assert.deepEqual(at(page(['a', 'x', 'c']), onB), [0, 1], 'replaced: the same place');
    assert.deepEqual(at(page(['a']), onB), [0, 0], 'gone: the nearest');
    assert.deepEqual(at(page(['a', 'b', 'b']), { si: 0, bi: 2 }), [0, 2], 'no key, as from the builder: by place');
    assert.deepEqual(at(page(['a']), null), [0, 0], 'nothing picked yet: the first');
    assert.equal(writer.followSelection(outlineOf({ sections: [{ blocks: [{ raw: 'x' }] }] }), null), null);
});

test('writer: an entry asked for is shown even when it cannot be written, so the view can say why', () => {
    const outline = outlineOf({ sections: [{ blocks: [{ use: '[[a]]' }, { raw: '*x*' }, { use: '[[b]]' }] }] });
    const at = selection => {
        const e = writer.followSelection(outline, selection);
        return e && [e.si, e.bi];
    };
    assert.deepEqual(at({ si: 0, bi: 1 }), [0, 1], 'raw Markdown picked in the preview');
    assert.deepEqual(at({ si: 0, bi: 1, key: outline[0].entries[1].key }), [0, 1], 'and kept while it stays');
    assert.deepEqual(at({ si: 0, bi: 1, key: 'gone' }), [0, 0], 'replaced: the nearest that can be written, not the raw one in its place');
    assert.deepEqual(at(null), [0, 0], 'nothing asked for: the first that can be written');
});

test('writer: the notice about inherited bullets links to the block they come from', () => {
    const { message } = writer.inheritedView({ id: 'base-1a', title: 'Base', content: ['a'] }, writer.entryContent(0, 0));
    assert.deepEqual(message.filter(part => typeof part !== 'string'), [{ block: 'base-1a', text: 'Base' }]);
    assert.equal(textOf(message),
        'These bullets are inherited from “Base”. Override to write bullets for this page only, starting from a copy.');
});
