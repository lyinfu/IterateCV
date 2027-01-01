import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseRecordText, parseYaml } from '../src/app/lib/record.js';
import { bulletAt, bulletStays, contentToMarkdown, markdownToContent, moveBullet, shownItemCount, writableContent } from '../src/app/lib/content-markdown.js';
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

// Moves the bullet at the caret, marked |, and gives the text back with the caret where it went; null if it stays.
function moved(marked, step) {
    const caret = marked.indexOf('|');
    const text = marked.replace('|', '');
    const move = moveBullet(text, caret, caret, step);
    if (!move) {
        return null;
    }
    const after = text.slice(0, move.from) + move.text + text.slice(move.to);
    assert.equal(move.start, move.end);
    return after.slice(0, move.start) + '|' + after.slice(move.start);
}

test('moveBullet: a bullet swaps with the one beside it, the caret going with it', () => {
    assert.equal(moved('- a\n- b|\n- c', -1), '- b|\n- a\n- c');
    assert.equal(moved('- a\n- b|\n- c', 1), '- a\n- c\n- b|');
    assert.equal(moved('- a|\n- b', -1), null, 'the first stays');
    assert.equal(moved('- a\n- b|', 1), null, 'the last stays');
});

test('moveBullet: a heading moves with its items; an item stays under its heading', () => {
    assert.equal(moved('- x\n- H|\n  - i\n  - j', -1), '- H|\n  - i\n  - j\n- x');
    assert.equal(moved('- H|\n  - i\n- x', 1), '- x\n- H|\n  - i');
    assert.equal(moved('- H\n  - i\n  - j|\n- x', -1), '- H\n  - j|\n  - i\n- x');
    assert.equal(moved('- H\n  - i|\n- x', -1), null, 'not out of its heading, upwards');
    assert.equal(moved('- H\n  - i|\n- x', 1), null, 'nor downwards');
});

test('moveBullet: blank lines between bullets stay put, and lines under a bullet move with it', () => {
    assert.equal(moved('- a\n\n- b|', -1), '- b|\n\n- a');
    assert.equal(moved('- a\n  more of a\n- b|', -1), '- b|\n- a\n  more of a');
    assert.equal(moved('- a\n  more| of a\n- b', 1), '- b\n- a\n  more| of a');
    assert.equal(moved('- a\n|\n- b', -1), null, 'a blank line has no bullet');
});

test('moveBullet: tabs nest as the Write view writes them', () => {
    assert.equal(moved('- H\n\t- i\n\t- j|', -1), '- H\n\t- j|\n\t- i');
    assert.equal(moved('- a\n- H|\n\t- i', -1), '- H|\n\t- i\n- a');
});

test('moveBullet: a selection moves within its bullet, and one across bullets stays', () => {
    const text = '- a\n- bcd';
    const move = moveBullet(text, 6, 8, -1);
    assert.deepEqual([move.start, move.end], [2, 4]);
    assert.equal(text.slice(0, move.from) + move.text + text.slice(move.to), '- bcd\n- a');
    assert.equal(moveBullet(text, 1, 7, -1), null);
});

test('moveBullet: a whole line selected with its newline moves, the selection with it', () => {
    const text = '- a\n- b\n- c';
    const move = moveBullet(text, 4, 8, -1);
    const after = text.slice(0, move.from) + move.text + text.slice(move.to);
    assert.equal(after, '- b\n- a\n- c');
    assert.equal(after.slice(move.start, move.end), '- b\n');
    assert.equal(moveBullet(text, 0, 8, 1), null, 'two whole lines are two bullets');
});

test('moveBullet: text before the first bullet is not a bullet', () => {
    assert.equal(moved('intro|\n- a', 1), null);
});

test('bulletStays: says why a bullet cannot move, and nothing when it can', () => {
    const at = (marked, step) => bulletStays(marked.replace('|', ''), marked.indexOf('|'), marked.indexOf('|'), step);
    assert.equal(at('- a|\n- b', -1), 'first');
    assert.equal(at('- a\n- b|', 1), 'last');
    assert.equal(at('- H\n  - i|\n- x', -1), 'firstUnderHeading');
    assert.equal(at('- H\n  - i|\n- x', 1), 'lastUnderHeading');
    assert.equal(at('- a\n|\n- b', 1), 'noBullet');
    assert.equal(at('intro|\n- a', 1), 'noBullet');
    assert.equal(bulletStays('- a\n- b', 1, 6, 1), 'severalBullets');
    assert.equal(at('- a\n- b|', -1), null);
});
