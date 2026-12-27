import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { tempDb } from './helpers.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage } from '../src/app/lib/render.js';

test('a theme is a layout plus a style, and may override block templates', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const modern = db.registry.themes.get('modern');
    assert.ok(modern.css.includes('Modern theme'));
    assert.deepEqual([...modern.templates.keys()], ['employment']);

    const { html, warnings } = renderPage(db.ctx, 'parody-en-7xn4dq');
    assert.deepEqual(warnings, []);
    assert.match(html, /<body class="cv theme-modern">/);
    assert.match(html, /Modern theme/, 'the style is inlined');
    assert.match(html, /<span class="cv-entry__location">Mexico<\/span>/, "the theme's employment template is used");

    const plain = renderPage(db.ctx, 'default-en-3fr8ws').html;
    assert.doesNotMatch(plain, /cv-entry__location/);
    assert.match(plain, /Default theme/);
});

test('theme.yml problems are reported, and the page still renders', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const theme = name => `${db.dir}/definitions/themes/${name}`;
    await fsp.mkdir(theme('broken'));
    await fsp.writeFile(`${theme('broken')}/theme.yml`, 'layout: nope.njk\nstyle: style.css\n');
    await fsp.mkdir(theme('escape'));
    await fsp.writeFile(`${theme('escape')}/theme.yml`, 'layout: ../../../../../etc/hosts\nstyle: x.css\n');
    await fsp.mkdir(theme('nofile'));
    await fsp.mkdir(theme('bad-syntax'));
    await fsp.writeFile(`${theme('bad-syntax')}/theme.yml`, 'layout: layout.njk\nstyle: style.css\ntemplates: {ghost: layout.njk}\n');
    await fsp.writeFile(`${theme('bad-syntax')}/layout.njk`, '{% if %}');
    await fsp.writeFile(`${theme('bad-syntax')}/style.css`, '');
    const registry = await loadRegistry(db.dir);
    const errors = registry.errors.join('\n');
    assert.match(errors, /themes\/broken: "layout": nope\.njk not found/);
    assert.match(errors, /themes\/escape: "layout": .* is outside the database/);
    assert.match(errors, /themes\/nofile: theme\.yml is missing/);
    assert.match(errors, /themes\/bad-syntax: /);
    assert.deepEqual([...registry.themes.keys()].sort(), ['default', 'modern']);

    const page = await db.store.create('pages', { data: { type: 'cv', options: { theme: 'broken' }, sections: [] } });
    const { html, warnings } = renderPage({ ...db.ctx, registry }, page.id);
    assert.match(warnings.join(), /unknown theme "broken"/);
    assert.match(html, /^<!doctype html>/);
});
