import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tempDb } from './helpers.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';

async function writeFiles(dir, files) {
    for (const [rel, text] of Object.entries(files)) {
        const file = path.join(dir, rel);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, text);
    }
}

/** Stands in for the app's own definitions, which none are published yet. */
async function builtInFixture(t) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-built-in-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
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
    await db.store.create('pages', { data: { type: 'cv', options: { theme }, sections: [{ blocks }] } }, { id });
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
    assert.ok(!registry.types.has('_employment') && !registry.themes.has('_default'));
});

test('without the app\'s own definitions, a database works as before', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const registry = await loadRegistry(db.dir, { builtIn: path.join(db.dir, 'nowhere') });
    assert.deepEqual(registry.errors, []);
    assert.ok([...registry.types.values(), ...registry.themes.values()].every(d => !d.builtIn));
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
    assert.equal(mine.pageType, 'cv');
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
        'child/theme.yml': 'extends: lost\n',
    });
    const registry = await loadRegistry(db.dir);
    const errors = registry.errors.join('\n');
    assert.match(errors, /^themes\/a: "extends" goes in a circle: a -> b -> a$/m);
    assert.match(errors, /^themes\/b: "extends" goes in a circle: b -> a -> b$/m);
    assert.match(errors, /^themes\/lost: "extends" names unknown theme "nowhere"$/m);
    assert.match(errors, /^themes\/letter: it lays out "letter" pages, but "default" lays out "cv" pages$/m);
    assert.match(errors, /^themes\/child: "extends": theme "lost" has a problem/m);
    assert.deepEqual([...registry.themes.keys()].sort(), ['default', 'modern']);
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

test('roles: a type\'s own name its fields; one without them reads the old names; bad ones are reported', async t => {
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
    assert.equal(registry.rolesOf('note').title, 'FormalName');
    assert.equal(registry.rolesOf('missing').start, 'StartDate');
    const errors = registry.errors.join('\n');
    assert.match(errors, /^blocks\/odd: "roles": unknown role "heading"/m);
    assert.match(errors, /^blocks\/blank: "roles\.title" must name a field/m);
});
