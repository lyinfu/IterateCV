import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renameLinks, upgradeDefinitionFile, upgradeRecordText } from '../src/app/lib/upgrade/format-2.js';
import { applyUpgrade, planUpgrade } from '../src/app/lib/upgrade/index.js';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';
import { parseRecordText, timestamp, withNewMetadata } from '../src/app/lib/record.js';

const CREATED = '2026-01-01T19:04:05.000Z';
const IDS = new Set(['a', 'ok']);
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const FORMAT_1 = {
    'db.yaml': 'app: iteratecv\nformat: 1\n',
    'meta/types/job/template.njk': '<p>{{ block.meta.Name }} {{ block["meta"].Year }}</p>',
    'meta/types/job/schema.json': '{\n    "type": "object",\n    "required": ["meta"],\n    "properties": {\n        "meta": { "type": "object" }\n    }\n}\n',
    'meta/types/job/type.yml': '# A job\nname: Job\nskeleton:\n  # its fields\n  meta:\n    Name: ""\n',
    'meta/themes/plain/theme.yml': 'name: Plain\n# the HTML\nlayout: layout.njk\nstyle: style.css\n',
    'meta/themes/plain/layout.njk': '{% for s in sections %}{% for b in s.blocks %}{{ b.html | safe }}{% endfor %}{% endfor %}',
    'meta/themes/plain/style.css': '',
    'data/blocks/base-1aaaaa.yml.md': '---\n# kept\ntype: job\nmeta:\n  Name: Acme\n  Year: 2020\n---\nSee [[variant-2bbbbb.yml]].\n',
    'data/blocks/variant-2bbbbb.yml.md': '---\nuse: "[[base-1aaaaa.yml]]"\nmeta:\n  Name: Acme Ltd\n---\n',
    'data/pages/cv-3ccccc.yml.md': [
        '---',
        'type: cv',
        'options:',
        '  theme: plain',
        'settings:',
        '  hiddenMeta: [Year]',
        'sections:',
        '  - blocks:',
        '      - use: "[[variant-2bbbbb.yml|Variant]]"',
        '        meta:',
        '          Year: 2021',
        'references:',
        '  "[[variant-2bbbbb.yml]]": {type: job, meta: {Name: Acme Ltd}, content: []}',
        '---',
        '',
    ].join('\n'),
};

async function makeDatabase(t, files) {
    const parent = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-format-2-'));
    t.after(() => fsp.rm(parent, { recursive: true, force: true }));
    const root = path.join(parent, 'db');
    for (const [rel, text] of Object.entries(files)) {
        await fsp.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
        await fsp.writeFile(path.join(root, rel), text);
    }
    await fsp.mkdir(path.join(parent, 'backups'));
    return { root, backup: path.join(parent, 'backups') };
}

test('format 2: an upgraded database opens, links up and renders', async t => {
    const { root, backup } = await makeDatabase(t, FORMAT_1);
    await applyUpgrade(root, { backup });

    assert.ok(!fs.existsSync(path.join(root, 'meta')));
    assert.ok(fs.existsSync(path.join(root, 'definitions/blocks/job/template.njk')));
    const store = await new Store(root).load();
    const registry = await loadRegistry(root);
    assert.deepEqual(registry.errors, []);
    assert.equal(registry.themes.get('plain').pageType, '_cv', 'and on through format 3');

    const base = store.get('blocks', 'base-1aaaaa');
    assert.match(base.text, /^---\n# kept\ntype: job\nfields:\n {2}Name: Acme\n/, 'comments and order are kept');
    assert.match(base.data.metadata.created, TIME);
    assert.equal(base.body, 'See [[variant-2bbbbb.icv]].\n', 'links in the body are renamed too');

    const page = store.get('pages', 'cv-3ccccc').data;
    assert.equal(page.sections[0].blocks[0].use, '[[variant-2bbbbb.icv|Variant]]');
    assert.deepEqual(page.sections[0].blocks[0].fields, { Year: 2021 });
    assert.deepEqual(page.settings, { references: { exclude: { fields: ['Year'] } } }, 'hiddenMeta, renamed by format 2 and moved by format 3');
    assert.deepEqual(page.references['[[variant-2bbbbb.icv]]'].fields, { Name: 'Acme Ltd' });

    const { html, warnings } = renderPage({ store, registry, config: { general: {} } }, 'cv-3ccccc');
    assert.match(html, /<p>Acme Ltd 2021<\/p>/);
    assert.deepEqual(warnings, []);
});

test('format 2: the plan takes created times from the database itself, not the scratch copy', async t => {
    const { root } = await makeDatabase(t, FORMAT_1);
    const old = new Date('2020-05-06T07:08:09Z');
    await fsp.utimes(path.join(root, 'data/blocks/base-1aaaaa.yml.md'), old, old);
    const plan = await planUpgrade(root, { target: 2 });
    const write = plan.steps[0].changes.find(c => c.path === 'data/blocks/base-1aaaaa.icv.md');
    assert.equal(parseRecordText(write.text).data.metadata.created, '2020-05-06T07:08:09.000Z');
});

test('format 2: record edits that would change more than the keys fall back to writing the frontmatter out whole', () => {
    const text = '---\ntype: job\n# gone\ncontent:\n  - meta:\n      - A heading named meta\n---\n';
    const upgraded = upgradeRecordText(text, 'x', CREATED, IDS);
    assert.match(upgraded.note, /written out whole/);
    const { data } = parseRecordText(upgraded.text);
    assert.deepEqual(data, { type: 'job', content: [{ meta: ['A heading named meta'] }], metadata: { created: CREATED } });
});

test('format 2: records it cannot upgrade safely', () => {
    assert.throws(() => upgradeRecordText('---\nmeta: {A: 1}\nfields: {B: 2}\n---\n', 'data/blocks/x.yml.md', CREATED, IDS), /x\.yml\.md: has both "meta" and "fields"/);
    assert.throws(() => upgradeRecordText('---\nmetadata: mine\n---\n', 'x', CREATED, IDS), /"metadata" is now kept by the app/);
    const broken = upgradeRecordText('---\nmeta: [\nuse: "[[a.yml]]"\n---\nbody\n', 'x', CREATED, IDS);
    assert.equal(broken.text, '---\nfields: [\nuse: "[[a.icv]]"\n---\nbody\n');
    assert.match(broken.note, /cannot be read/);
});

test('format 2: a record keeps a created time it already has, and one without frontmatter gets some', () => {
    const kept = upgradeRecordText('---\nmetadata:\n  created: "2001-01-01T00:00:00Z"\n---\n', 'x', CREATED, IDS);
    assert.equal(parseRecordText(kept.text).data.metadata.created, '2001-01-01T00:00:00Z');
    assert.equal(upgradeRecordText('Just a body\n', 'x', CREATED, IDS).text, `---\nmetadata:\n  created: "${CREATED}"\n---\nJust a body\n`);
});

test('format 2: keys already under metadata are kept, with created added', () => {
    const block = upgradeRecordText('---\ntitle: A\nmetadata:\n  # where it came from\n  source: LinkedIn\nlang: en\n---\n', 'x', CREATED, IDS);
    assert.equal(block.text, `---\ntitle: A\nmetadata:\n  # where it came from\n  source: LinkedIn\n  created: "${CREATED}"\nlang: en\n---\n`);
    assert.equal(block.note, undefined);
    const flow = upgradeRecordText('---\nmetadata: {source: LinkedIn}\n---\n', 'x', CREATED, IDS);
    assert.deepEqual(parseRecordText(flow.text).data.metadata, { source: 'LinkedIn', created: CREATED });
    assert.match(flow.note, /written out whole/);
});

test('format 2: links to records, in every spelling format 1 renames', () => {
    assert.equal(renameLinks('[[a.yml]] [[a.yml.md]] [[a.yml#h]] [[a.yml|A]] [[dir/a.yml]] [[a]] [[a#h|A]] [[a.md]] [[ok.icv]]', IDS),
        '[[a.icv]] [[a.icv]] [[a.icv#h]] [[a.icv|A]] [[dir/a.icv]] [[a.icv]] [[a.icv#h|A]] [[a.md]] [[ok.icv]]');
    assert.equal(renameLinks('[[a ]] [[ a.yml ]] [[ dir/a#h]]', IDS), '[[a.icv]] [[a.icv]] [[dir/a.icv#h]]', 'spaces format 1 ignored are dropped');
    assert.equal(renameLinks('[[a .yml]] [[dir/ a]]', IDS), '[[a .yml]] [[dir/ a]]', 'links format 1 did not read as a record stay');
    assert.equal(renameLinks('[[settings.yml]] [[notes/plan.yml.md]] [[Weekly notes]]', IDS), '[[settings.yml]] [[notes/plan.yml.md]] [[Weekly notes]]', 'links to files that are not records stay');
});

test('format 2: definitions', () => {
    assert.equal(upgradeDefinitionFile('types/job/template.njk', FORMAT_1['meta/types/job/template.njk']).text,
        '<p>{{ block.fields.Name }} {{ block["fields"].Year }}</p>');
    assert.equal(upgradeDefinitionFile('types/job/schema.json', FORMAT_1['meta/types/job/schema.json']).text,
        '{\n    "type": "object",\n    "required": ["fields"],\n    "properties": {\n        "fields": { "type": "object" }\n    }\n}\n');
    assert.equal(upgradeDefinitionFile('types/job/type.yml', FORMAT_1['meta/types/job/type.yml']).text,
        '# A job\nname: Job\nskeleton:\n  # its fields\n  fields:\n    Name: ""\n');
    assert.equal(upgradeDefinitionFile('themes/plain/theme.yml', FORMAT_1['meta/themes/plain/theme.yml']).text,
        'name: Plain\n# the HTML\nlayout: layout.njk\nstyle: style.css\npageType: cv\n');
    assert.equal(upgradeDefinitionFile('themes/plain/theme.yml', 'name: P\npageType: letter\n'), null, 'a page type already given is kept');
    assert.equal(upgradeDefinitionFile('themes/plain/style.css', '.meta {}'), null);
});

test('new records get their own created time, after everything else', () => {
    assert.match(timestamp(), TIME);
    assert.equal(withNewMetadata('title: A\nmetadata:\n  created: "old"\n  other: x\nfields: {}\n', CREATED),
        `title: A\nfields: {}\nmetadata:\n  created: "${CREATED}"\n`);
});
