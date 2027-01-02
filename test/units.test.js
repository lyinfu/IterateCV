import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinRecordText, parseRecordText, splitFrontmatter } from '../src/app/lib/record.js';
import { generateId, isSafeName, slugify } from '../src/app/lib/ids.js';
import { parseLink, toLink } from '../src/app/lib/links.js';
import { formatDate, groupContent, parseDateFormat } from '../src/app/lib/filters.js';
import { mergeBlock } from '../src/app/lib/resolve.js';
import { replaceTopLevelKey } from '../src/app/lib/port.js';
import { appendToTopLevelKey, spliceTopLevelKey } from '../src/app/lib/top-level-key.js';

test('records: frontmatter and body round-trip; dates stay strings', () => {
    const text = '---\n# note\ntype: employment\nfields:\n  StartDate: 1938-03-01\n---\nbody text\n';
    const r = parseRecordText(text);
    assert.equal(r.data.fields.StartDate, '1938-03-01');
    assert.equal(r.body, 'body text\n');
    assert.equal(joinRecordText(r.yaml, r.body), text);
    assert.deepEqual(parseRecordText('---\n---\n').data, {});
    assert.deepEqual(splitFrontmatter('no frontmatter'), { yaml: '', body: 'no frontmatter' });
    assert.throws(() => parseRecordText('---\na: 1\n'), /closing/);
    assert.throws(() => parseRecordText('---\n- a\n---\n'), /mapping/);
});

test('ids: slugs keep any script', () => {
    assert.equal(slugify('Hamon Academy (Lisa Lisa’s)'), 'hamon-academy-lisa-lisa-s');
    assert.equal(slugify('核心技能 / 职位'), '核心技能-职位');
    assert.equal(slugify('ジョセフ・ジョースター'), 'ジョセフ-ジョースター');
    assert.equal(slugify('경력 사항'), '경력-사항');
    assert.equal(slugify('Café Déjà'), 'café-déjà');
    assert.equal(slugify('हिन्दी अनुभव'), 'हिन्दी-अनुभव', 'combining marks are kept');
    assert.equal(slugify('خبرة العمل'), 'خبرة-العمل');
    assert.equal(slugify('Ⅻ Résumé ２０２６'), 'ⅻ-résumé-２０２６');
    assert.equal(slugify('🚀 !!! ✨'), '', 'no letters or digits: no slug');
    assert.equal(slugify('Café'), slugify('Café'), 'NFD and NFC give the same slug');
    assert.equal(slugify('Café'), 'café');
});

test('ids: slugs are capped in bytes, between whole characters', () => {
    const cjk = slugify('经'.repeat(30));
    assert.equal(cjk, '经'.repeat(20), '20 CJK characters are 60 bytes');
    assert.equal(slugify('a'.repeat(100)).length, 60);
    const marked = slugify('क्ष'.repeat(10), 20);
    assert.ok(Buffer.byteLength(marked) <= 20);
    assert.equal(marked.length % 'क्ष'.length, 0, 'never cuts a character from its marks');
    assert.equal(slugify('ab cd ef', 6), 'ab-cd', 'no trailing hyphen after the cut');
});

test('ids: suffix and fallback; unsafe names are rejected', () => {
    assert.match(generateId('Speedwagon Foundation'), /^speedwagon-foundation-[0-9a-z]{6}$/);
    assert.match(generateId('职位'), /^职位-[0-9a-z]{6}$/);
    assert.match(generateId('🚀', 'employment'), /^employment-[0-9a-z]{6}$/);
    assert.match(generateId(undefined, 'cv'), /^cv-[0-9a-z]{6}$/);
    for (const bad of ['', '../x', 'a/b', '.hidden', 'a\\b']) {
        assert.equal(isSafeName(bad), false, bad);
    }
    assert.equal(isSafeName('EMPEN1 Speedwagon 1'), true);
    assert.equal(isSafeName('核心技能-7q2k9d'), true);
});

test('links: the spellings Obsidian resolves to the record name the same id, and no others', () => {
    for (const l of ['[[foo-1a.icv]]', '[[foo-1a.icv.md]]', '[[data/blocks/foo-1a.icv|Foo]]', ' [[foo-1a.icv#h]] ']) {
        assert.equal(parseLink(l), 'foo-1a', l);
    }
    for (const l of ['[[foo-1a]]', '[[foo-1a#h]]', '[[foo-1a.md]]', '[[foo-1a.yml]]', '[[foo-1a.yml.md]]', '[[.icv]]', 'foo']) {
        assert.equal(parseLink(l), null, l);
    }
    assert.equal(parseLink(3), null);
    assert.equal(toLink('foo-1a'), '[[foo-1a.icv]]');
});

test('blocks: fields merges by field, content replaces, types must match', () => {
    const base = { type: 'employment', lang: 'en', fields: { A: 1, B: 2 }, content: ['x'] };
    const merged = mergeBlock(base, { use: '[[b]]', fields: { B: null, C: 3 } });
    assert.deepEqual(merged, { type: 'employment', lang: 'en', fields: { A: 1, B: null, C: 3 }, content: ['x'] });
    assert.deepEqual(mergeBlock(base, { content: ['y'] }).content, ['y']);
    assert.throws(() => mergeBlock(base, { type: 'skill' }), /does not match/);
    assert.throws(() => mergeBlock(base, { fields: [] }), /mapping/);
});

test('filters: dates and content groups', () => {
    assert.equal(formatDate('1938-03-01', 'MMM. yyyy'), 'Mar. 1938');
    assert.equal(formatDate('2026-01', 'yyyy.MM'), '2026.01');
    assert.equal(formatDate(null, 'yyyy', 'Present'), 'Present');
    assert.equal(formatDate('summer', 'yyyy'), 'summer');
    assert.equal(formatDate('1937', 'MMM. yyyy'), '1937', 'a part the date lacks goes, with the text before the next part');
    assert.equal(formatDate('1937-05', 'd MMM yyyy'), 'May 1937');
    assert.equal(formatDate('1937', '(yyyy)'), '(1937)', 'text around the whole date stays');
    const spanish = "d 'de' MMMM 'de' yyyy";
    for (const [format, lang, day, month, year] of [
        [spanish, 'es', '5 de marzo de 1938', 'marzo de 1938', '1938'],
        ['MMMM d, yyyy', 'en', 'March 5, 1938', 'March 1938', '1938'],
        ['yyyy年M月d日', 'zh', '1938年3月5日', '1938年3月', '1938年'],
        ['MMM dd yyyy', 'en', 'Mar 05 1938', 'Mar 1938', '1938'],
        ['yyyy-MM-dd', 'en', '1938-03-05', '1938-03', '1938'],
        ['dd/MM/yyyy', 'es', '05/03/1938', '03/1938', '1938'],
        ['d MMMM yyyy', 'ru', '5 марта 1938', 'март 1938', '1938'],
        ['LLLL yyyy', 'ru', 'март 1938', 'март 1938', '1938'],
        ["yy 'o''clock'", 'en', "38 o'clock", "38 o'clock", "38 o'clock"],
        ['yyyy (MMM)', 'en', '1938 (Mar)', '1938 (Mar)', '1938'],
        ['yyyy年（M月）', 'zh', '1938年（3月）', '1938年（3月）', '1938年'],
        ['yyyy [MMMM d]', 'en', '1938 [March 5]', '1938 [March]', '1938'],
        ['(MMM) yyyy', 'en', '(Mar) 1938', '(Mar) 1938', '1938'],
        ['yyyy)', 'en', '1938)', '1938)', '1938)'],
    ]) {
        assert.deepEqual(['1938-03-05', '1938-03', '1938'].map(date => formatDate(date, format, '', lang)), [day, month, year], `${format} (${lang})`);
    }
    assert.deepEqual(parseDateFormat('d de MMMM de yyyy').unknown, ['de'], 'unquoted words are reported');
    assert.deepEqual(parseDateFormat(`${spanish} MMMMM`).unknown, ['MMMMM']);
    assert.deepEqual(parseDateFormat(spanish).unknown, []);
    assert.deepEqual(groupContent(['a', 'b', { H: ['c'] }, { '-Hidden': ['d'] }, 'e']), [
        { heading: null, items: ['a', 'b'] },
        { heading: 'H', items: ['c'] },
        { heading: null, items: ['e'] },
    ]);
});

test('port: replacing a top-level key keeps the rest as written', () => {
    const src = '# top comment\nsections:\n  - title: A # keep\nreferences:\n  old: 1\n# trailing comment\nextra: true\n';
    const out = replaceTopLevelKey(src, 'references', { '[[a.icv]]': { type: 'x' } });
    assert.equal(out, '# top comment\nsections:\n  - title: A # keep\nreferences:\n  "[[a.icv]]":\n    type: x\n# trailing comment\nextra: true\n');
    assert.equal(replaceTopLevelKey('a: 1\n', 'references', {}), 'a: 1\nreferences: {}\n');
});

test('top-level key: no replacement lines remove the key', () => {
    const src = 'title: T\ncontent:\n  - a\n# about fields\nfields: {}\n';
    assert.equal(spliceTopLevelKey(src, 'content', []), 'title: T\n# about fields\nfields: {}\n');
    assert.equal(spliceTopLevelKey('title: T\n', 'content', []), 'title: T\n');
    const remarks = 'remarks: |-\n  Notes\n  # shortlisted firms\nsections: []\n';
    assert.equal(spliceTopLevelKey(remarks, 'remarks', ['remarks: |-', '  Notes', '  # shortlisted firms']), remarks,
        'in multi-line text, a last line starting with # is text, not a comment after the key');
    assert.equal(spliceTopLevelKey('fields:\n  A: 1\n  # about B\nB: 2\n', 'fields', ['fields:', '  A: 3']), 'fields:\n  A: 3\n  # about B\nB: 2\n');
});

test('top-level key: comments after the last key are kept', () => {
    const src = 'title: T\ncontent:\n  - a\n#  - old wording\n# trailing\n';
    assert.equal(spliceTopLevelKey(src, 'content', []), 'title: T\n#  - old wording\n# trailing\n');
    assert.equal(spliceTopLevelKey(src, 'content', ['content:', '  - b']), 'title: T\ncontent:\n  - b\n#  - old wording\n# trailing\n');
});

test('top-level key: lines are added at the end of a key, as indented as its own, before trailing comments', () => {
    assert.equal(appendToTopLevelKey('fields:\n    A: 1 # a\n# about b\nb: 2\n', 'fields', ['B: 2']), 'fields:\n    A: 1 # a\n    B: 2\n# about b\nb: 2\n');
    assert.equal(appendToTopLevelKey('fields: {A: 1}\n', 'fields', ['B: 2']), null, 'a value on the key\'s own line');
    assert.equal(appendToTopLevelKey('a: 1\n', 'fields', ['B: 2']), null);
});
