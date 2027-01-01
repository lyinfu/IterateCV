import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { BUILT_IN_DIR, loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';

async function writeFiles(dir, files) {
    for (const [rel, text] of Object.entries(files)) {
        const file = path.join(dir, rel);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, text);
    }
}

/** The app's own definitions, with more of them to test with. */
async function builtInFixture(t) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-built-in-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    await fsp.cp(BUILT_IN_DIR, dir, { recursive: true });
    await writeFiles(dir, {
        '_macros.njk': '{% macro shout(text) %}{{ text | upper }}!{% endmacro %}',
        'locale.yml': 'en:\n  note: Note\n  present: Now\n',
        'blocks/_note/template.njk': '{% import "_macros.njk" as m %}<p>{{ labels.note }}: {{ m.shout(block.fields.Text) }}</p>',
        'themes/_base/theme.yml': 'name: Base\nlayout: layout.njk\nstyle: style.css\n',
        'themes/_base/layout.njk': '<body class="theme-{{ theme.id }}">{% for s in sections %}{% for b in s.blocks %}{{ b.html | safe }}{% endfor %}{% endfor %}<style>{{ style | safe }}</style></body>',
        'themes/_base/style.css': '.base {}',
    });
    return dir;
}

async function withPage(db, id, theme, blocks) {
    await db.store.create('pages', { data: { type: '_cv', options: { icv: { theme } }, sections: [{ blocks }] } }, { id });
}

test('names starting with "_" are kept for the app: a database\'s are reported and left out', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions'), {
        'blocks/_employment/template.njk': 'MINE',
        'themes/_default/theme.yml': 'layout: x.njk\nstyle: x.css\n',
        'schemas/mine.json': '{"$id": "_common"}',
        '_macros.njk': '',
    });
    const registry = await loadRegistry(db.dir);
    const errors = registry.errors.join('\n');
    assert.match(errors, /^blocks\/_employment: names starting with "_" are kept for the app's own; rename it$/m);
    assert.match(errors, /^themes\/_default: names starting with "_"/m);
    assert.match(errors, /^schemas\/mine\.json: \$id "_common" starts with "_"/m);
    assert.match(errors, /^definitions\/_macros\.njk: names starting with "_"/m);
    assert.ok(!registry.types.has('_employment'));
    assert.equal(registry.themes.get('_default').builtIn, true, 'the app\'s own stays, not the database\'s');
});

test('page types: the app\'s own CV, with the options it checks, defaults and keeps local', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const cv = db.registry.pageTypes.get('_cv');
    assert.equal(cv.builtIn, true);
    assert.equal(db.registry.pageTypeOf(undefined), cv, 'a page that names none is a CV');
    assert.equal(db.registry.pageTypeOf('letter'), undefined);
    assert.deepEqual(cv.check({ type: '_cv', sections: [] }), []);
    assert.deepEqual(cv.check({ type: '_cv', title: 'T', options: { icv: { theme: 'x', compact: true }, accent: 1 }, sections: [{ options: { icv: { sort: '-EndDate', class: 'c' }, columns: 2 } }] }), []);
    assert.deepEqual(cv.check({ type: '_cv', colour: 'red', options: { icv: { class: 'c' } }, sections: [{ heading: 'X', options: { icv: { theme: 'x' } } }] }), [
        '/: unknown key "colour"', '/options/icv: unknown key "class"', '/sections/0: unknown key "heading"', '/sections/0/options/icv: unknown key "theme"',
    ], 'each scope takes the keys that mean something there');
    assert.deepEqual(cv.check({ type: 'cv' }), ['/type must be equal to constant', '/ must have required property \'sections\'']);
    assert.deepEqual(cv.options, { icv: { sort: 'date' } });
    assert.deepEqual(cv.localOptions, ['class']);
});

test('page types: a database can add its own, whose schema checks the keys it adds and its fields', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions'), {
        'pages/letter/type.yml': 'name: Letter\nskeleton:\n  fields:\n    recipient: ""\n',
        'pages/letter/schema.json': JSON.stringify({ properties: { fields: { required: ['recipient'] }, signature: { type: 'string' } } }),
        'pages/bare/schema.json': '{}',
        'themes/letter/theme.yml': 'pageType: letter\nlayout: layout.njk\nstyle: style.css\n',
        'themes/letter/layout.njk': '<p>To {{ page.fields.recipient }}</p>',
        'themes/letter/style.css': '',
    });
    await db.store.create('pages', { data: { type: 'letter', fields: { recipient: 'Dio' }, signature: 'JJ', options: { icv: { theme: 'letter' } } } }, { id: 'l' });
    const registry = await loadRegistry(db.dir);
    assert.deepEqual(registry.errors, ['pages/bare: type.yml is missing']);
    const letter = registry.pageTypes.get('letter');
    assert.equal(letter.name, 'Letter');
    assert.deepEqual(letter.check({ type: 'letter', fields: {}, sections: [] }), ['/: unknown key "sections"', '/fields must have required property \'recipient\'']);
    const { html, warnings } = renderPage({ ...db.ctx, registry }, 'l');
    assert.deepEqual(warnings, ['definitions: pages/bare: type.yml is missing']);
    assert.match(html, /<p>To Dio<\/p>/);
    await db.store.create('pages', { data: { type: 'memo' } }, { id: 'm' });
    assert.throws(() => renderPage({ ...db.ctx, registry }, 'm'), /type "memo", which cannot be rendered; known types: _cv, letter/);
});

test('the app\'s own definitions sit next to the database\'s, which can use them and override labels', async t => {
    const db = await tempDb();
    const builtIn = await builtInFixture(t);
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions'), {
        'blocks/project/template.njk': '{% import "_macros.njk" as m %}<p>{{ m.shout(block.fields.Name) }} {{ labels.present }}</p>',
        'themes/mine/theme.yml': 'extends: _base\nstyle: mine.css\n',
        'themes/mine/mine.css': '.mine {}',
    });
    await withPage(db, 'p', 'mine', [{ type: '_note', fields: { Text: 'hi' } }, { type: 'project', fields: { Name: 'rocket' } }]);
    const registry = await loadRegistry(db.dir, { builtIn });
    assert.deepEqual(registry.errors, []);
    assert.equal(registry.types.get('_note').builtIn, true);
    assert.equal(registry.types.get('project').builtIn, false);
    const { html, warnings } = renderPage({ ...db.ctx, registry }, 'p');
    assert.deepEqual(warnings, []);
    assert.match(html, /<p>Note: HI!<\/p>/);
    assert.match(html, /<p>ROCKET! Present<\/p>/, 'the database\'s labels win over the app\'s');
    assert.match(html, /<style>\.base \{\}\n\.mine \{\}<\/style>/);
});

test('extends: a theme takes what it leaves out from another, and adds its CSS after the other\'s', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions/themes'), {
        'mine/theme.yml': 'name: Mine\nextends: modern\nstyle: style.css\ntemplates:\n  profile: profile.njk\n',
        'mine/style.css': '.mine {}',
        'mine/profile.njk': '<p>MY PROFILE</p>',
        'plain/theme.yml': 'extends: mine\n',
    });
    const registry = await loadRegistry(db.dir);
    assert.deepEqual(registry.errors, []);
    const [modern, mine, plain] = ['modern', 'mine', 'plain'].map(id => registry.themes.get(id));
    assert.equal(mine.css, `${modern.css}\n.mine {}`);
    assert.equal(mine.layout, modern.layout);
    assert.deepEqual([...mine.templates.keys()].sort(), ['employment', 'profile'], 'templates add to the other theme\'s');
    assert.equal(mine.pageType, '_cv');
    assert.equal(plain.css, mine.css, 'a theme with nothing of its own is the other theme');

    const page = db.store.get('pages', 'default-en-3fr8ws');
    await db.store.update('pages', page.id, { yaml: page.yaml.replace('theme: default', 'theme: plain') }, { rev: page.rev });
    const { html } = renderPage({ ...db.ctx, registry }, page.id);
    assert.match(html, /<p>MY PROFILE<\/p>/);
    assert.match(html, /class="cv theme-plain"/);
});

test('extends: unknown, circular and mismatched themes are reported', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions/themes'), {
        'a/theme.yml': 'extends: b\n',
        'b/theme.yml': 'extends: a\n',
        'lost/theme.yml': 'extends: nowhere\n',
        'letter/theme.yml': 'extends: default\npageType: letter\n',
        'memo/theme.yml': 'extends: default\npageType: memo\n',
        'child/theme.yml': 'extends: lost\n',
    });
    await writeFiles(path.join(db.dir, 'definitions/pages'), { 'letter/type.yml': 'name: Letter\n' });
    const registry = await loadRegistry(db.dir);
    const errors = registry.errors.join('\n');
    assert.match(errors, /^themes\/a: "extends" goes in a circle: a -> b -> a$/m);
    assert.match(errors, /^themes\/b: "extends" goes in a circle: b -> a -> b$/m);
    assert.match(errors, /^themes\/lost: "extends" names unknown theme "nowhere"$/m);
    assert.match(errors, /^themes\/letter: it lays out "letter" pages, but "default" lays out "_cv" pages$/m);
    assert.match(errors, /^themes\/memo: "pageType" names unknown page type "memo"$/m);
    assert.match(errors, /^themes\/child: "extends": theme "lost" has a problem/m);
    assert.deepEqual([...registry.themes.values()].filter(theme => !theme.builtIn).map(theme => theme.id).sort(), ['default', 'modern']);
});

test('the app\'s own files not named "_…" are reported, so they cannot hide the database\'s', async t => {
    const db = await tempDb();
    const builtIn = await builtInFixture(t);
    t.after(db.cleanup);
    await writeFiles(builtIn, { 'macros.njk': '', 'blocks/note/template.njk': '' });
    const errors = (await loadRegistry(db.dir, { builtIn })).errors.join('\n');
    assert.match(errors, /^app: definitions\/macros\.njk: the app's own names start with "_"$/m);
    assert.match(errors, /^app: blocks\/note: the app's own names start with "_"$/m);
});

test('roles: a type\'s own name its fields; one without them has none; bad ones are reported', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await writeFiles(path.join(db.dir, 'definitions/blocks'), {
        'work/template.njk': '', 'work/type.yml': 'roles:\n  title: name\n  start: startDate\n',
        'note/template.njk': '',
        'odd/template.njk': '', 'odd/type.yml': 'roles:\n  heading: name\n',
        'blank/template.njk': '', 'blank/type.yml': 'roles:\n  title: " "\n',
    });
    const registry = await loadRegistry(db.dir);
    assert.deepEqual(registry.rolesOf('work'), { title: 'name', start: 'startDate' });
    assert.deepEqual(registry.rolesOf('note'), {});
    assert.deepEqual(registry.rolesOf('missing'), {});
    const errors = registry.errors.join('\n');
    assert.match(errors, /^blocks\/odd: "roles": unknown role "heading"/m);
    assert.match(errors, /^blocks\/blank: "roles\.title" must name a field/m);
});
