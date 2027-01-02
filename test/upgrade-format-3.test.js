import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { legacyRoles, upgradePageData, upgradePageText, upgradeSettings, upgradeTemplate } from '../src/app/lib/upgrade/format-3.js';
import { applyUpgrade, planUpgrade } from '../src/app/lib/upgrade/index.js';
import { Store } from '../src/app/lib/store.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';

const PAGE = [
    '---',
    'type: cv # a CV',
    'options:',
    '  theme: plain # mine',
    '  accent: red',
    'sections:',
    '  - title: Jobs',
    '    options:',
    '      # newest end first',
    '      sort:',
    '        - by: EndDate',
    '          order: desc',
    '      compact: true',
    '      columns: 2',
    '    blocks:',
    '      - use: "[[job-1aaaaa.icv]]"',
    '      - type: award',
    '        fields: { EventDate: 2020 }',
    '---',
    'A body.',
    '',
].join('\n');

const FORMAT_2 = {
    'db.yaml': 'app: iteratecv\nformat: 2\n',
    'definitions/blocks/job/template.njk': '<p class="{{ \'tight\' if options.compact }}">{{ block.fields.FormalName }}</p>',
    'definitions/blocks/job/type.yml': '# A job\nname: Job\nskeleton:\n  fields:\n    FormalName: ""\n    StartDate: ""\n',
    'definitions/blocks/award/template.njk': '<p>{{ block.fields.EventDate }}</p>',
    'definitions/blocks/note/template.njk': '<p>{{ block.content }}</p>',
    'definitions/blocks/note/type.yml': 'name: Note\nskeleton:\n  content: []\n',
    'definitions/blocks/own/template.njk': '',
    'definitions/blocks/own/type.yml': 'roles:\n  title: Name\n',
    'definitions/themes/plain/theme.yml': 'name: Plain\nlayout: layout.njk\nstyle: style.css\npageType: cv # for CVs\n',
    'definitions/themes/plain/layout.njk': '{% for s in sections %}<section class="{{ s.classes }}">{% for b in s.blocks %}{{ b.html | safe }}{% endfor %}</section>{% endfor %}',
    'definitions/themes/plain/style.css': '',
    'data/blocks/job-1aaaaa.icv.md': '---\ntype: job\nfields:\n  FormalName: Acme\n  EndDate: 2021\n---\n',
    'data/pages/cv-3ccccc.icv.md': PAGE,
    'data/pages/flow-4ddddd.icv.md': '---\ntype: cv\noptions: {theme: plain}\nsections:\n  - options: {sort: false}\n    blocks: []\n---\n',
};

async function makeDatabase(t, files) {
    const parent = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-format-3-'));
    t.after(() => fsp.rm(parent, { recursive: true, force: true }));
    const root = path.join(parent, 'db');
    for (const [rel, text] of Object.entries(files)) {
        await fsp.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
        await fsp.writeFile(path.join(root, rel), text);
    }
    await fsp.mkdir(path.join(parent, 'backups'));
    return { root, backup: path.join(parent, 'backups') };
}

test('format 3: options the app reads go under icv, cv is _cv, and other keys stay', () => {
    const page = {
        type: 'cv',
        options: { accent: 1, theme: 'plain', sort: 'kept' },
        sections: [{ options: { compact: true, columns: 2, class: 'x' } }, { title: 'none' }, 'odd'],
    };
    assert.deepEqual(upgradePageData(page, 'p'), {
        type: '_cv',
        options: { accent: 1, icv: { theme: 'plain' }, sort: 'kept' },
        sections: [{ options: { icv: { compact: true, class: 'x' }, columns: 2 } }, { title: 'none' }, 'odd'],
    }, 'a page\'s sort was the theme\'s, and stays so');
    assert.throws(() => upgradePageData({ options: { theme: 'a', icv: { theme: 'b' } } }, 'p'), /p: has both "options.theme" and "options.icv.theme"/);
    assert.throws(() => upgradePageData({ options: { theme: 'a', icv: 'b' } }, 'p'), /"options.icv" is not a mapping/);
});

test('format 3: block types get the roles their skeleton, schema or blocks have', () => {
    assert.deepEqual(legacyRoles({ skeleton: { fields: { FormalName: '' } } }, { properties: { fields: { properties: { StartDate: {} } } } }, new Set(['EventDate'])),
        { title: 'FormalName', start: 'StartDate', date: 'EventDate' });
    assert.deepEqual(legacyRoles({}, null), {});
});

test('format 3: templates read options.icv', () => {
    assert.equal(upgradeTemplate('{{ options.compact }} {{ section.options.sort }} {{ page.options.theme }} {{ options.accent }} {{ options.icv.class }}'),
        '{{ options.icv.compact }} {{ section.options.icv.sort }} {{ page.options.icv.theme }} {{ options.accent }} {{ options.icv.class }}');
});

test('format 3: an upgraded database keeps comments, opens and renders', async t => {
    const { root, backup } = await makeDatabase(t, FORMAT_2);
    const plan = await planUpgrade(root);
    const notes = plan.steps[0].changes.filter(c => c.note).map(c => `${c.path}: ${c.note}`);
    assert.deepEqual(notes, ['data/pages/flow-4ddddd.icv.md: written out whole: comments and formatting in it are not kept'], 'flow-style options are written out whole');
    const written = plan.steps[0].changes.filter(c => c.op === 'write').map(c => c.path).sort();
    assert.deepEqual(written, [
        'data/pages/cv-3ccccc.icv.md', 'data/pages/flow-4ddddd.icv.md', 'db.yaml',
        'definitions/blocks/award/type.yml', 'definitions/blocks/job/template.njk', 'definitions/blocks/job/type.yml', 'definitions/themes/plain/theme.yml',
    ], 'a type with roles, or no role fields, is left alone');

    await applyUpgrade(root, { backup });
    const read = rel => fsp.readFile(path.join(root, rel), 'utf8');
    assert.equal(await read('data/pages/cv-3ccccc.icv.md'), PAGE
        .replace('type: cv # a CV', 'type: _cv # a CV')
        .replace('  theme: plain # mine', '  icv:\n    theme: plain # mine')
        .replace('      # newest end first\n      sort:\n        - by: EndDate\n          order: desc\n      compact: true',
            '      # newest end first\n      icv:\n        sort:\n          - by: EndDate\n            order: desc\n        compact: true'));
    assert.equal(await read('definitions/themes/plain/theme.yml'), 'name: Plain\nlayout: layout.njk\nstyle: style.css\npageType: _cv # for CVs\n');
    assert.equal(await read('definitions/blocks/job/type.yml'), '# A job\nname: Job\nroles:\n  title: FormalName\n  start: StartDate\n  end: EndDate\nskeleton:\n  fields:\n    FormalName: ""\n    StartDate: ""\n');
    assert.equal(await read('definitions/blocks/award/type.yml'), 'roles:\n  date: EventDate\n', 'a type without type.yml gets one');
    assert.match(await read('definitions/blocks/job/type.yml'), /end: EndDate/, 'a field only its blocks have counts');

    const store = await new Store(root).load();
    const registry = await loadRegistry(root);
    assert.deepEqual(registry.errors, []);
    const { html, warnings } = renderPage({ store, registry, config: {} }, 'cv-3ccccc');
    assert.deepEqual(warnings, []);
    assert.match(html, /<section class="cv-section cv-section--1 cv-section--compact"><div[^>]*><p class="tight">Acme<\/p>/);
    store.close();
});

test('format 3: an empty sort stays date order', () => {
    const page = { sections: [{ options: { sort: null } }, { options: { sort: false } }] };
    assert.deepEqual(upgradePageData(page, 'p').sections.map(s => s.options), [{ icv: { sort: 'date' } }, { icv: { sort: false } }]);
});

const changeOf = (plan, rel) => plan.steps[0].changes.find(c => c.path === rel);

test('format 3: pages without a theme keep the database\'s own default, unless config.yaml names another', async t => {
    const files = {
        'db.yaml': 'app: iteratecv\nformat: 2\n',
        'definitions/themes/default/theme.yml': 'name: Mine\nlayout: layout.njk\nstyle: style.css\npageType: cv\n',
        'definitions/themes/default/layout.njk': '{% for s in sections %}{% for b in s.blocks %}{{ b.html | safe }}{% endfor %}{% endfor %}',
        'definitions/themes/default/style.css': '',
        'data/pages/none-1aaaaa.icv.md': '---\ntype: cv # a CV\nsections:\n  - options:\n      sort: # newest first\n    blocks: []\n---\n',
        'data/pages/other-2bbbbb.icv.md': '---\ntype: cv\noptions:\n  accent: red\nsections: []\n---\n',
        'data/pages/own-3ccccc.icv.md': '---\ntype: cv\noptions:\n  theme: default\nsections: []\n---\n',
    };
    const { root } = await makeDatabase(t, files);
    const plan = await planUpgrade(root);
    const none = changeOf(plan, 'data/pages/none-1aaaaa.icv.md');
    assert.equal(none.text, '---\ntype: _cv # a CV\noptions:\n  icv:\n    theme: default\nsections:\n  - options:\n      icv:\n        sort: date # newest first\n    blocks: []\n---\n');
    assert.match(none.note, /^its theme was the default, your own "default"/);
    assert.equal(changeOf(plan, 'data/pages/other-2bbbbb.icv.md').text, '---\ntype: _cv\noptions:\n  icv:\n    theme: default\n  accent: red\nsections: []\n---\n');
    assert.equal(changeOf(plan, 'data/pages/own-3ccccc.icv.md').note, undefined);

    const named = await planUpgrade(root, { defaultTheme: 'default' });
    assert.equal(changeOf(named, 'data/pages/other-2bbbbb.icv.md').text, '---\ntype: _cv\noptions:\n  accent: red\nsections: []\n---\n', 'config.yaml still gives it');
});

test('format 3: templates themes name anywhere in the database, and what they import, read options.icv; a page\'s own key of that name is noted', async t => {
    const files = {
        'db.yaml': 'app: iteratecv\nformat: 2\n',
        'definitions/themes/plain/theme.yml': 'layout: ../../../layouts/page.html\nstyle: style.css\npageType: cv\ntemplates:\n  job: job.jinja\n',
        'definitions/themes/plain/style.css': '',
        'definitions/themes/plain/job.jinja': '{% import "helpers.html" as h with context %}{{ h.tight() }}',
        'definitions/helpers.html': '{% macro tight() %}{{ options.compact }}{% endmacro %}',
        'layouts/page.html': '<body class="{{ options.class }}">{{ options["sort"] }}</body>',
        'data/pages/p-1aaaaa.icv.md': '---\ntype: cv\noptions:\n  theme: plain\n  class: wide\nsections: []\n---\n',
    };
    const { root } = await makeDatabase(t, files);
    const plan = await planUpgrade(root);
    const layout = changeOf(plan, 'layouts/page.html');
    assert.equal(layout.text, '<body class="{{ options.icv.class }}">{{ options["sort"] }}</body>', 'other spellings are left, as the checklist says');
    assert.match(layout.note, /^it read options\.class, now options\.icv\.class; data\/pages\/p-1aaaaa\.icv\.md sets its own "class"/);
    assert.equal(changeOf(plan, 'definitions/helpers.html').text, '{% macro tight() %}{{ options.icv.compact }}{% endmacro %}');
    assert.equal(changeOf(plan, 'definitions/themes/plain/job.jinja'), undefined, 'unchanged');
});

test('format 3: hiddenFields and hiddenTypes move under settings.references.exclude, in the place of the first', () => {
    assert.deepEqual(upgradeSettings({ a: 1, hiddenTypes: ['p'], b: 2, hiddenFields: ['M'] }, 'here'),
        { a: 1, references: { exclude: { types: ['p'], fields: ['M'] } }, b: 2 });
    assert.deepEqual(upgradeSettings({ references: { other: true }, hiddenFields: [] }, 'here'),
        { references: { other: true, exclude: { fields: [] } } });
    assert.equal(upgradeSettings({ references: { exclude: { fields: ['M'] } } }, 'here'), null, 'already format 3');
    assert.equal(upgradeSettings(undefined, 'here'), null);
    assert.throws(() => upgradeSettings({ hiddenFields: ['A'], references: { exclude: { fields: ['B'] } } }, 'cv.icv.md'),
        /cv\.icv\.md: has both settings\.hiddenFields and settings\.references\.exclude\.fields/);
    assert.throws(() => upgradeSettings({ hiddenTypes: ['A'], references: 'x' }, 'cv.icv.md'), /settings\.references is not a mapping/);
});

const SETTINGS_PAGE = '---\n# the page\ntype: cv\nsettings:\n  hiddenTypes: [profile]\n  hiddenFields:\n    - Mobile\nsections: [] # none yet\n---\nBody.\n';
const pageFile = text => {
    const [, yaml, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    return { path: 'cv.icv.md', text, parts: { yaml, body }, data: yaml ? JSON.parse(JSON.stringify(yamlLoad(yaml))) : {} };
};

test('format 3: settings are rewritten in place, and comments in them are reported', () => {
    const { text, note } = upgradePageText(pageFile(SETTINGS_PAGE));
    assert.equal(text, '---\n# the page\ntype: _cv\nsettings:\n  references:\n    exclude:\n      fields:\n        - Mobile\n      types:\n        - profile\nsections: [] # none yet\n---\nBody.\n');
    assert.equal(note, undefined);
    const commented = upgradePageText(pageFile(SETTINGS_PAGE.replace('  hiddenTypes: [profile]', '  # why\n  hiddenTypes: [profile]')));
    assert.equal(commented.note, 'settings written out again: comments inside them are not kept');
});

test('format 3: pages in the trash are upgraded too', async t => {
    const trashed = '.icv-trash/pages/2026-12-30T10-00-00-000Z/old-5eeeee.icv.md';
    const { root, backup } = await makeDatabase(t, {
        'db.yaml': 'app: iteratecv\nformat: 2\n',
        'data/pages/cv-3ccccc.icv.md': SETTINGS_PAGE,
        [trashed]: '---\ntype: cv\noptions:\n  theme: plain\nsettings:\n  hiddenFields: [Email]\nsections:\n  - options:\n      compact: true\n    blocks: []\n---\n',
    });
    const plan = await planUpgrade(root);
    assert.deepEqual(plan.steps[0].changes.map(c => c.path), ['data/pages/cv-3ccccc.icv.md', trashed, 'db.yaml']);
    await applyUpgrade(root, { backup });
    assert.equal(await fsp.readFile(path.join(root, trashed), 'utf8'),
        '---\ntype: _cv\noptions:\n  icv:\n    theme: plain\nsettings:\n  references:\n    exclude:\n      fields:\n        - Email\nsections:\n  - options:\n      icv:\n        compact: true\n    blocks: []\n---\n');
    const store = await new Store(root).load();
    assert.deepEqual(store.get('pages', 'cv-3ccccc').data.settings, { references: { exclude: { types: ['profile'], fields: ['Mobile'] } } });
    store.close?.();
});

test('format 3: a page that still has the old settings is told their new names', async t => {
    const { root } = await makeDatabase(t, { 'db.yaml': 'app: iteratecv\nformat: 3\n' });
    const cv = (await loadRegistry(root)).pageTypes.get('_cv');
    assert.deepEqual(cv.check({ type: '_cv', sections: [], settings: { hiddenFields: ['A'], hiddenTypes: ['b'] } }), [
        '/settings: unknown key "hiddenFields"; it is settings.references.exclude.fields now',
        '/settings: unknown key "hiddenTypes"; it is settings.references.exclude.types now',
    ]);
});

test('format 3: an include outside the database is left alone, and a step that would write outside writes nothing', async t => {
    const { root, backup } = await makeDatabase(t, {
        'db.yaml': 'app: iteratecv\nformat: 2\n',
        'definitions/blocks/note/template.njk': '{% include "../../outside.njk" %}{{ options.compact }}',
        'data/pages/p-1aaaaa.icv.md': '---\ntype: cv\nsections: []\n---\n',
    });
    await fsp.writeFile(path.join(root, '..', 'outside.njk'), '{{ options.compact }}');
    const plan = await planUpgrade(root);
    assert.ok(!plan.steps[0].changes.some(c => c.path.includes('outside')));
    await applyUpgrade(root, { backup });
    assert.equal(await fsp.readFile(path.join(root, '..', 'outside.njk'), 'utf8'), '{{ options.compact }}');
    assert.equal(await fsp.readFile(path.join(root, 'definitions/blocks/note/template.njk'), 'utf8'), '{% include "../../outside.njk" %}{{ options.icv.compact }}');

    const page = path.join(root, 'data/pages/p-1aaaaa.icv.md');
    const before = await fsp.readFile(page, 'utf8');
    const stray = { from: 3, to: 4, summary: 'stray', plan: async () => [
        { op: 'write', path: 'data/pages/p-1aaaaa.icv.md', before, text: 'changed' },
        { op: 'write', path: '../stray.txt', before: null, text: 'x' },
    ] };
    await assert.rejects(applyUpgrade(root, { backup, upgrades: [stray], target: 4 }), /\.\.\/stray\.txt is outside the database/);
    assert.equal(await fsp.readFile(page, 'utf8'), before, 'nothing of the step was written');
});
