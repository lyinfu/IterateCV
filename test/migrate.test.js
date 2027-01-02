import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBody, readNote } from '../src/app/lib/migrate/markdown.js';
import { isKeepableName, mapType, planMigration, stripCode, typeCodeOf } from '../src/app/lib/migrate/plan.js';
import { formatReport, migrate } from '../src/app/lib/migrate/index.js';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V1_VAULT = path.join(HERE, '..', 'legacy', 'v1', 'IterateCV'); // the v1 example vault in this repo

async function tempDir(t, prefix) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    return dir;
}

async function writeVault(dir, files) {
    for (const [rel, text] of Object.entries(files)) {
        await fsp.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
        await fsp.writeFile(path.join(dir, rel), text);
    }
}

test('v1 notes: fields, lists and links as Dataview read them', () => {
    const note = readNote([
        '---', 'StartDate: 1938-03-01', 'tags: [cv]', '---', '',
        '# FormalName:: Speedwagon', 'Position:: Specialist', '**Location**:: Mexico',
        '---',
        '- first',
        '  continued',
        '    - nested',
        '- [x] a task',
        '## Core Modules',
        '- module',
        '## -Notes',
        '- hidden',
        '```dataviewjs', '- not a list item', 'Key:: not a field', '```',
        'Some prose v1 ignored.',
        '(0x1:: Title) [[Linked]]',
    ].join('\n'));
    assert.deepEqual(note.meta, { FormalName: 'Speedwagon', Position: 'Specialist', Location: 'Mexico', '0x1': 'Title', StartDate: '1938-03-01', tags: ['cv'] });
    assert.deepEqual(note.lists.map(l => [l.heading, l.text, l.depth]), [
        [null, 'first continued', 0],
        [null, 'nested', 2],
        [null, 'a task', 0],
        ['Core Modules', 'module', 0],
        ['-Notes', 'hidden', 0],
    ]);
    assert.deepEqual(note.ignored, ['Some prose v1 ignored.']);
    assert.ok(note.hasCode);
    assert.deepEqual(note.links.at(-1), { heading: '-Notes', level: 2, targets: ['Linked'] });

    const cv = parseBody('[[Before any heading]]\n## 0xab\n(0xab:: TITLE)\n[[A]] [[Folder/B|b]]\n⚙<div style="display:none;">\n(0xab.options:: {"appendNewline": false})\n</div>\n');
    assert.deepEqual(cv.links, [{ heading: '0xab', level: 2, targets: ['A', 'B'] }]);
    assert.deepEqual(cv.ignored, []);
});

test('v1 type codes', () => {
    assert.equal(typeCodeOf('EMPEN1 Speedwagon 1'), 'EMPEN');
    assert.equal(typeCodeOf('AWDEN Overview'), null);
    assert.deepEqual(mapType('EDUZH'), { type: 'education', lang: 'zh' });
    assert.deepEqual(mapType('PRJEN'), { type: 'PRJEN', unknown: true });
    assert.deepEqual(mapType('PRJEN', { PRJEN: { type: 'project', lang: 'en' } }), { type: 'project', lang: 'en' });
    assert.deepEqual(mapType('PRJEN', { PRJEN: 'project' }), { type: 'project' });
});

test('the example vault: what becomes what', async () => {
    const { blocks, pages, report } = await planMigration(V1_VAULT);
    assert.equal(blocks.length, 33);
    assert.equal(report.variants.length, 10);
    assert.deepEqual(pages.map(p => p.id), ['rsmen1-default', 'rsmen2-modified', 'rsmzh1-default', 'ymlen1']);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(report.unknownTypes, []);
    const skipped = Object.fromEntries(report.skipped.map(s => [path.basename(s.file), s.reason]));
    assert.match(skipped['AWDEN Overview.md'], /no type code/);
    assert.match(skipped['RSMHB1 Default.md'], /no headings followed by \[\[links\]\]/);
    assert.match(skipped['XPTZH1 Default Layout.md'], /layout \(template zh1\)/);
    assert.match(skipped['CNVEN1 Port to YAML.md'], /converter/);

    const block = id => blocks.find(b => b.id === id).data;
    assert.deepEqual(block('empen1-speedwagon'), {
        type: 'employment', lang: 'en',
        fields: { FormalName: 'Speedwagon Anti-Vampire Programme', Position: 'Vampire Containment Specialist', StartDate: '1938-03-01', EndDate: '1939-03-01', Location: 'Mexico' },
    });
    const v1 = block('empen1-speedwagon-1');
    assert.equal(v1.use, '[[empen1-speedwagon.icv]]');
    assert.equal(v1.fields, undefined, 'the same fields as its base');
    assert.deepEqual(v1.content.at(-1), { '-Notes': ['These are my hidden notes, which are not displayed', 'Because the header starts with `-`', 'Useful for archiving previous versions'] });
    assert.deepEqual(Object.keys(block('empen1-speedwagon-2').fields), ['FormalName', 'Position']);
    assert.deepEqual(block('eduzh1-hamon-academy-1').content, [{ 'Core Modules': ['呼吸基础', '进攻性波纹操控', '波纹操控战斗策略', '击打吸血鬼缓解压力'] }]);

    const page = id => pages.find(p => p.id === id).data;
    const en = page('rsmen1-default');
    assert.equal(en.lang, 'en');
    assert.deepEqual(en.sections.map(s => s.title ?? null), [null, 'Personal Statement', 'Professional Experience', 'Education', 'ACTIVITIES & ACHIEVEMENTS', 'SKILLS & PROFICIENCY']);
    assert.deepEqual(en.sections[4].options, { compact: true });
    assert.deepEqual(en.sections[2].blocks, [{ use: '[[empen1-speedwagon-1.icv]]' }, { use: '[[empen2-stardust-1.icv]]' }]);
    assert.equal(page('rsmzh1-default').lang, 'zh', 'from the zh1 layout that renders it');
    const yml = page('ymlen1');
    assert.equal(yml.lang, 'en');
    assert.deepEqual(yml.sections[0].blocks[0].use, '[[prfen1.icv]]');
    const inlineTypes = yml.sections.flatMap(s => s.blocks).filter(b => b.type).map(b => b.type);
    assert.deepEqual(inlineTypes, ['skill', 'employment'], 'inline blocks get v2 types');
});

test('the example vault migrates into a clean database, and renders like v1', async t => {
    const target = await tempDir(t, 'iteratecv-migrated-');
    const result = await migrate(V1_VAULT, target);
    assert.deepEqual(result.issues, []);
    assert.ok(fs.existsSync(path.join(target, 'migration-report.md')));
    const store = await new Store(target).load();
    const ctx = { store, registry: await loadRegistry(target), config: {} };

    const en = renderPage(ctx, 'rsmen1-default');
    assert.deepEqual(en.warnings, []);
    for (const text of ['<h2 class="cv-section__title">Professional Experience</h2>', 'Position: Paranormal Investigator', 'Jan. 1987 – Dec. 1989', 'Ripple Hero Award']) {
        assert.ok(en.html.includes(text), text);
    }
    assert.doesNotMatch(en.html, /hidden notes/);
    assert.match(en.html, /<p class="cv-content"><strong>Ripple Hero Award<\/strong>/, 'awards are paragraphs, as in v1');

    const zh = renderPage(ctx, 'rsmzh1-default');
    assert.deepEqual(zh.warnings, []);
    for (const text of ['职位: 超自然现象调查员', '1987.01 – 1989.12', '<strong>核心课程</strong>: 呼吸基础、进攻性波纹操控', 'class="cv-profile__avatar"']) {
        assert.ok(zh.html.includes(text), text);
    }
    assert.doesNotMatch(zh.html, /英国伦敦/, "zh1 does not show the address");

    // Nothing is overwritten: a second run is refused before writing anything.
    const count = fs.readdirSync(path.join(target, 'data', 'blocks')).length;
    await assert.rejects(migrate(V1_VAULT, target), /already exist .* nothing was written/);
    assert.equal(fs.readdirSync(path.join(target, 'data', 'blocks')).length, count);
});

test('edge cases: missing fields, attachments, own types, YAML CVs with references and settings', async t => {
    const vault = await tempDir(t, 'iteratecv-vault-');
    await writeVault(vault, {
        'files/me.png': 'not really a png',
        '600 Elements/EMPEN1 Acme.md': '---\nStartDate: 2020-01-01\nLocation: Paris\n---\n# FormalName:: Acme\n',
        '600 Elements/EMPEN1 Acme 1.md': '---\nStartDate: 2020-01-01\n---\n# FormalName:: Acme\n- Did things\n',
        '600 Elements/PRFZH1.md': '# FormalName:: 张三\nAvatar:: ![[me.png]]\n',
        '600 Elements/PRJEN1 Rocket.md': '# FormalName:: Rocket\n- Built it\n',
        '600 Elements/PRJEN2 Boat.md': '# FormalName:: Boat\n- Sailed it\n',
        '700 Applications/CV.md': '## Projects\n[[PRJEN1 Rocket]]\n[[Nowhere]]\n[[Elsewhere.icv.md]]\n',
        '700 Applications/YAML CV.md': [
            'sections:',
            '  - title: ""',
            '    options: {appendNewline: false, newlineHeight: 80%, sort: false}',
            '    blocks:',
            '      - use: "[[EMPEN1 Acme 1]]"',
            '      - use: "[[Gone]]"',
            '      - type: EMPEN',
            '        meta: {FormalName: Inline, StartDate: 2021-01-01}',
            '      - raw: "Markdown"',
            'settings:',
            '  hiddenMeta: [Mobile, PRFEN.Email]',
            '  hiddenTypes: [PRFEN]',
            'references:',
            '  "[[EMPEN1 Acme 1]]": {type: EMPEN, meta: {FormalName: Old}}',
            '  "[[Gone]]": {type: SKLEN, content: ["kept copy"]}',
        ].join('\n'),
    });
    const target = await tempDir(t, 'iteratecv-migrated-');
    const result = await migrate(vault, target, { types: { PRJEN: { type: 'project', lang: 'en' } } });
    const { report } = result.plan;
    const warnings = report.warnings.map(w => `${w.file}: ${w.message}`).join('\n');

    const store = await new Store(target).load();
    const variant = store.get('blocks', 'empen1-acme-1').data;
    assert.deepEqual(variant.fields, { Location: null }, 'a field the variant lacks is emptied, not inherited');
    assert.equal(store.get('blocks', 'prfzh1').data.fields.Avatar, '/blob/me.png');
    assert.equal(fs.readFileSync(path.join(target, 'blob', 'me.png'), 'utf8'), 'not really a png');
    assert.equal(store.get('blocks', 'prjen1-rocket').data.type, 'project');
    assert.deepEqual(report.unknownTypes, []);

    const cv = store.get('pages', 'cv').data;
    assert.deepEqual(cv.sections[0].blocks, [{ use: '[[prjen1-rocket.icv]]' }, { use: '[[Nowhere.icv]]' }, { use: '[[Elsewhere.icv]]' }], 'a link to no block names the record it would be');
    assert.match(warnings, /CV\.md: \[\[Nowhere\]\] is not a block note/);

    const ycv = store.get('pages', 'yaml-cv').data;
    assert.deepEqual(ycv.sections[0].options, { icv: { sort: false, compact: true } }, 'in the shape of the current format');
    assert.match(warnings, /newlineHeight \(80%\) is not migrated/);
    assert.deepEqual(ycv.sections[0].blocks[2], { type: 'employment', fields: { FormalName: 'Inline', StartDate: '2021-01-01' } });
    assert.deepEqual(ycv.settings, { references: { exclude: { fields: ['Mobile', 'profile.Email'], types: ['profile'] } } });
    assert.equal(ycv.references['[[empen1-acme-1.icv]]'].fields.FormalName, 'Acme', 'copies are rebuilt from the migrated blocks');
    assert.deepEqual(ycv.references['[[Gone.icv]]'], { type: 'skill', content: ['kept copy'] }, 'a missing block keeps its v1 copy');

    // Without --types, the unknown code is kept as the type and reported.
    const plain = await planMigration(vault);
    assert.deepEqual(plain.report.unknownTypes, ['PRJEN']);
    assert.equal(plain.blocks.find(b => b.id === 'prjen1-rocket').data.type, 'PRJEN');
});

test('--all migrates what would be left out; --strip-codes and --keep-names', async t => {
    const vault = await tempDir(t, 'iteratecv-vault-');
    await writeVault(vault, {
        '600 Elements/EMPEN1 Acme.md': '# FormalName:: Acme\n- Built rockets\n',
        '600 Elements/EMPEN1 Acme 1.md': '# FormalName:: Acme\n- Built boats\n',
        '600 Elements/Overview.md': '# Things\n- an item\n',
        '600 Elements/STMEN1.md': '---\nbad: [unclosed\n---\n- A statement\n',
        '600 Elements/old/EMPEN1 Acme.md': '# FormalName:: Other Acme\n',
        '600 Elements/EMPEN2 Has#Hash.md': '# FormalName:: Hash\n',
        '700 Applications/RSMEN1 Main.md': '## Work\n[[EMPEN1 Acme 1]]\n[[STMEN1]]\n',
        '700 Applications/RSMEN2 Empty.md': '# Notes\nnothing linked here\n',
        '700 Applications/YMLEN1 Broken.md': 'sections:\n  - title: [oops\n',
    });

    // By default these are left out, and the report says --all would take them.
    const plain = await planMigration(vault);
    assert.deepEqual(plain.report.skipped.map(s => [s.file, Boolean(s.all)]), [
        [path.join('600 Elements', 'old', 'EMPEN1 Acme.md'), true],
        [path.join('600 Elements', 'Overview.md'), true],
        [path.join('600 Elements', 'STMEN1.md'), true],
        [path.join('700 Applications', 'RSMEN2 Empty.md'), true],
        [path.join('700 Applications', 'YMLEN1 Broken.md'), true],
    ]);

    const target = await tempDir(t, 'iteratecv-migrated-');
    const result = await migrate(vault, target, { all: true, stripCodes: true, keepNames: true });
    const { report } = result.plan;
    assert.deepEqual(report.skipped, []);
    const warnings = report.warnings.map(w => `${w.file}: ${w.message}`).join('\n');
    const store = await new Store(target).load();
    const ids = collection => store.list(collection).map(r => r.id).sort();

    // --keep-names: the note names are the ids, unless they cannot be (a # breaks links), or are taken.
    assert.deepEqual(ids('blocks'), ['EMPEN1 Acme', 'EMPEN1 Acme 1', 'EMPEN1 Acme 2', 'Overview', 'STMEN1', 'empen2-has-hash']);
    assert.ok(fs.existsSync(path.join(target, 'data', 'blocks', 'EMPEN1 Acme 1.icv.md')));
    assert.match(warnings, /EMPEN2 Has#Hash\.md: the note name cannot be an id as it is .* "empen2-has-hash"/);
    assert.match(warnings, /old\/EMPEN1 Acme\.md: .*has the same name; links in CVs go to that one/);
    assert.match(warnings, /old\/EMPEN1 Acme\.md: the id "EMPEN1 Acme" is taken by another note, so this one is "EMPEN1 Acme 2"/);
    assert.equal(store.get('blocks', 'EMPEN1 Acme 2').data.fields.FormalName, 'Other Acme');

    // --strip-codes: titles from note names lose the code.
    const variant = store.get('blocks', 'EMPEN1 Acme 1').data;
    assert.equal(variant.title, 'Acme 1');
    assert.equal(variant.use, '[[EMPEN1 Acme.icv]]');

    // --all: no type, unreadable frontmatter kept in remarks.
    const overview = store.get('blocks', 'Overview').data;
    assert.equal(overview.type, undefined);
    assert.equal(overview.title, 'Overview');
    assert.deepEqual(overview.content, [{ Things: ['an item'] }]);
    const statement = store.get('blocks', 'STMEN1').data;
    assert.equal(statement.type, 'statement');
    assert.match(statement.remarks, /^v1 frontmatter that is not valid YAML .*:\nbad: \[unclosed$/);
    assert.deepEqual(statement.content, ['A statement']);
    assert.ok(result.issues.some(i => i.id === 'Overview' && /no "type"/.test(i.message)), 'the doctor points at what needs fixing');

    assert.deepEqual(ids('pages'), ['RSMEN1 Main', 'RSMEN2 Empty', 'YMLEN1 Broken']);
    assert.equal(store.get('pages', 'RSMEN1 Main').data.title, 'Main');
    assert.deepEqual(store.get('pages', 'RSMEN2 Empty').data.sections, []);
    const broken = store.get('pages', 'YMLEN1 Broken').data;
    assert.deepEqual(broken.sections, []);
    assert.match(broken.remarks, /^v1 CV that is not valid YAML .*\nsections:\n {2}- title: \[oops/);

    // Ids with spaces render and link like any other.
    const ctx = { store, registry: await loadRegistry(target), config: {} };
    const main = renderPage(ctx, 'RSMEN1 Main');
    assert.match(main.html, /Built boats/);
    assert.match(main.html, /A statement/);

    assert.match(formatReport(report), /Options: `--all`, `--strip-codes`, `--keep-names`\./);
    assert.match(formatReport(plain.report), /5 notes not migrated \(5 of them would be with --all\)/);
});

test('YAML CVs: marked by `type: cv` in the body or the frontmatter, or starting with `sections:`', async t => {
    const vault = await tempDir(t, 'iteratecv-v1-');
    const sections = title => `sections:\n  - title: ${title}\n    blocks:\n      - use: "[[EMPEN1 Acme]]"\n`;
    const layout = "```dataviewjs\ninitRenderer('template/zh1')\n```\n";
    const notes = {
        '600 Elements/EMPEN1 Acme.md': '# FormalName:: Acme\n- Did things\n',
        '700 Applications/A body.md': `---\ntags: [x]\n---\n\ntype: cv\n${sections('Body')}`,
        '700 Applications/B quoted.md': `"type": 'cv' # a CV\n${sections('Quoted')}`,
        '700 Applications/C frontmatter.md': `---\ntype: cv\ntags: [x]\n${sections('Front')}---\n# Notes\nanything\n`,
        '700 Applications/D renders itself.md': `---\ntype: cv\nRenderFile: "[[D renders itself]]"\n${sections('Self')}---\n${layout}`,
        '700 Applications/E old.md': sections('Old'),
        '700 Applications/F both.md': `---\ntype: cv\n${sections('Front')}---\ntype: cv\n${sections('Body wins')}`,
        '700 Applications/G markdown.md': '---\ntype: cv\n---\n## Markdown\n[[EMPEN1 Acme]]\n',
        '700 Applications/H other.md': `type: letter\n${sections('Other')}`,
    };
    for (const [file, text] of Object.entries(notes)) {
        await fsp.mkdir(path.dirname(path.join(vault, file)), { recursive: true });
        await fsp.writeFile(path.join(vault, file), text);
    }

    const { pages, report } = await planMigration(vault);
    assert.deepEqual(pages.map(p => [p.id, p.data.type, p.data.lang, p.data.sections]), [
        ['a-body', 'en', 'Body'],
        ['b-quoted', 'en', 'Quoted'],
        ['c-frontmatter', 'en', 'Front'],
        ['d-renders-itself', 'zh', 'Self'],
        ['e-old', 'en', 'Old'],
        ['f-both', 'en', 'Body wins'],
        ['g-markdown', 'en', 'Markdown'],
    ].map(([id, lang, title]) => [id, 'cv', lang, [{ title, blocks: [{ use: '[[empen1-acme.icv]]' }] }]]));
    assert.deepEqual(report.pages.map(p => p.format), [...Array(6).fill('YAML'), 'Markdown']);
    assert.deepEqual(report.skipped.map(s => path.basename(s.file)), ['H other.md']);
    assert.deepEqual(report.warnings, [
        { file: path.join('700 Applications', 'C frontmatter.md'), message: 'top-level keys that are not part of the CV are dropped: tags' },
    ]);
});

test('strip codes, keepable names', () => {
    assert.equal(stripCode('EMPEN1 Speedwagon 1'), 'Speedwagon 1');
    assert.equal(stripCode('RSMZH1  默认'), '默认');
    assert.equal(stripCode('PRFEN1'), 'PRFEN1', 'a name that is only a code stays');
    assert.equal(stripCode('Overview notes'), 'Overview notes');
    assert.ok(isKeepableName('EMPEN1 Speedwagon 1'));
    assert.ok(isKeepableName('简历 默认'));
    for (const bad of ['a|b', 'a#b', 'a^b', 'a[b', '.hidden', 'x'.repeat(250)]) {
        assert.ok(!isKeepableName(bad), bad);
    }
});

test('--all: an old CV without headings, its links to blocks divided by ---, gets sections without titles', async t => {
    const vault = await tempDir(t, 'iteratecv-vault-');
    await writeVault(vault, {
        '600 Elements/PRFEN1.md': '# FormalName:: Jo\n',
        '600 Elements/PRFZH1.md': '# FormalName:: 乔\n',
        '600 Elements/SKLEN1.md': '- Hamon\n',
        '700 Applications/RSMHB1 Old.md': [
            '```dataviewjs', 'await dv.view("[[PRFEN1]]")', '```', '',
            '[[PRFEN1]]', '[[PRFZH1]]', '', '---', '', '***', '[[SKLEN1]] and [[Some Note]]', '![[photo.png]]', '',
        ].join('\n'),
    });
    const plain = await planMigration(vault);
    assert.deepEqual(plain.pages, [], 'left out without --all');

    const { pages, report } = await planMigration(vault, { all: true });
    assert.deepEqual(pages[0].data.sections, [
        { blocks: [{ use: '[[prfen1.icv]]' }, { use: '[[prfzh1.icv]]' }] },
        { blocks: [{ use: '[[sklen1.icv]]' }] },
    ], 'links in code, embeds and links to other notes are left out; empty runs are not sections');
    const warnings = report.warnings.map(w => w.message).join('\n');
    assert.match(warnings, /its 2 runs of links to blocks, divided by ---, are sections without titles/);
    assert.match(warnings, /not blocks are left out: \[\[Some Note\]\]/);
    assert.match(warnings, /its blocks are in en \(2\), zh \(1\); lang is en, the most used/);
});

test('attachments: links by path find the right file, and files with the same name get different blob names', async t => {
    const vault = await tempDir(t, 'iteratecv-vault-');
    await writeVault(vault, {
        'files/company/logo.png': 'company',
        'files/university/logo.png': 'university',
        '600 Elements/EDUEN1 Uni.md': '# FormalName:: Uni\nLogo:: ![[files/university/logo.png]]\n',
        '600 Elements/EMPEN1 Co.md': '# FormalName:: Co\nLogo:: ![[files/company/logo.png]]\n',
        '600 Elements/EMPEN2 Other.md': '# FormalName:: Other\nLogo:: ![[logo.png]]\n',
        '600 Elements/EMPEN3 Escape.md': '# FormalName:: Escape\nLogo:: ![[../outside/logo.png]]\n',
        '700 Applications/CV.md': '## Work\n[[EMPEN1 Co]]\n',
    });
    const target = await tempDir(t, 'iteratecv-migrated-');
    const { plan } = await migrate(vault, target);
    const store = await new Store(target).load();
    const logo = id => store.get('blocks', id).data.fields.Logo;
    const blob = url => fs.readFileSync(path.join(target, url), 'utf8');
    assert.equal(blob(logo('eduen1-uni')), 'university');
    assert.equal(blob(logo('empen1-co')), 'company');
    assert.notEqual(logo('eduen1-uni'), logo('empen1-co'));
    assert.equal(plan.assets.length, 2, 'a file linked twice is copied once');
    // A bare name is ambiguous: the first match is used, with a warning.
    assert.equal(blob(logo('empen2-other')), 'company');
    assert.match(plan.report.warnings.map(w => w.message).join('\n'), /2 files in the vault are named logo\.png/);
    // A path that leaves the vault falls back to the name, not to a file outside it.
    assert.equal(blob(logo('empen3-escape')), 'company');
});
