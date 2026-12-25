import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseRecordText, parseYaml } from '../src/app/lib/record.js';
import { bulletAt, contentToMarkdown, markdownToContent, shownItemCount, writableContent } from '../src/app/lib/content-markdown.js';
import { EXAMPLE_DB } from './helpers.js';

test('content markdown: every example block reads back as written', async () => {
    const dir = path.join(EXAMPLE_DB, 'data', 'blocks');
    for (const file of await fsp.readdir(dir)) {
        const { content } = parseYaml(parseRecordText(await fsp.readFile(path.join(dir, file), 'utf8')).yaml);
        if (content === undefined) {
            continue;
        }
        const writable = writableContent(content);
        assert.ok(writable, file);
        assert.deepEqual(markdownToContent(contentToMarkdown(writable)), writable, file);
    }
});

test('content markdown: a bullet with indented bullets under it is a heading', () => {
    const content = ['First **item**', { 'Core Modules': ['Breathing', 'Ripple'] }, 'Last', { '-Notes': ['Old wording'] }];
    const markdown = '- First **item**\n- Core Modules\n  - Breathing\n  - Ripple\n- Last\n- -Notes\n  - Old wording';
    assert.equal(contentToMarkdown(content), markdown);
    assert.deepEqual(markdownToContent(markdown), content);
});

test('content markdown: reads Markdown as people type and paste it', () => {
    assert.deepEqual(markdownToContent(''), []);
    assert.deepEqual(markdownToContent('Just typing'), ['Just typing']);
    assert.deepEqual(markdownToContent('* one\n\n+ two\n-\n- '), ['one', 'two'], 'other markers; blank lines and empty bullets dropped');
    assert.deepEqual(markdownToContent('- a long\n  bullet\ncontinued'), ['a long\nbullet\ncontinued']);
    assert.deepEqual(markdownToContent('- Heading\n  - '), [{ Heading: [] }], 'an empty bullet keeps a heading with no items');
    assert.deepEqual(markdownToContent('- H\n\t- a\n      - deeper'), [{ H: ['a', 'deeper'] }], 'one level of nesting');
    assert.deepEqual(markdownToContent('  - indented\n- less'), ['indented', 'less']);
    assert.deepEqual(markdownToContent('- \n  - orphan'), ['orphan'], 'no heading text: the items stay plain');
    assert.equal(contentToMarkdown(['a\nb', { H: [] }]), '- a\n  b\n- H\n  - ');
});

test('content markdown: says when content cannot be shown without changing it', () => {
    assert.deepEqual(writableContent([2024, ' padded ', '']), ['2024', 'padded']);
    assert.deepEqual(writableContent([{ A: ['a'], B: ['b'] }]), [{ A: ['a'] }, { B: ['b'] }], 'several headings in one entry render the same split');
    assert.equal(writableContent('text'), null);
    assert.equal(writableContent([{ H: [{ deeper: ['x'] }] }]), null);
    assert.equal(writableContent([{ H: 'not a list' }]), null);
    assert.equal(writableContent([null]), null);
    assert.equal(writableContent(['- looks like a bullet\n- inside one item']), null);
    assert.equal(writableContent([{ '': ['no heading'] }]), null);
});

test('content markdown: counts the items the CV shows', () => {
    assert.equal(shownItemCount(['a', { H: ['b', 'c'] }, { '-Notes': ['d'] }, { A: ['e'], '-B': ['f'] }]), 4);
});

test('content markdown: finds the bullet at the caret', () => {
    const markdown = '- First item\n  goes on\n- Heading\n  - a\n  - b\n\n- Last';
    assert.deepEqual(bulletAt(markdown, 3), { text: 'First item goes on', items: 0 });
    assert.deepEqual(bulletAt(markdown, markdown.indexOf('goes')), { text: 'First item goes on', items: 0 });
    assert.deepEqual(bulletAt(markdown, markdown.indexOf('Heading')), { text: 'Heading', items: 2 });
    assert.deepEqual(bulletAt(markdown, markdown.indexOf('- b') + 3), { text: 'b', items: 0 });
    assert.equal(bulletAt(markdown, markdown.indexOf('\n\n') + 1), null);
});

test('content-markdown: nesting can be written with another level, such as a tab, and reads back the same', () => {
    const content = ['a\nmore', { H: ['x'] }];
    const markdown = contentToMarkdown(content, '\t');
    assert.equal(markdown, '- a\n\tmore\n- H\n\t- x');
    assert.deepEqual(markdownToContent(markdown), content);
});
