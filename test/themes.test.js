import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { tempDb } from './helpers.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { renderPage, renderThemeSample } from '../src/app/lib/render.js';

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
    assert.deepEqual([...registry.themes.values()].filter(theme => !theme.builtIn).map(theme => theme.id).sort(), ['default', 'modern']);

    const page = await db.store.create('pages', { data: { type: '_cv', options: { icv: { theme: 'broken' } }, sections: [] } });
    const { html, warnings } = renderPage({ ...db.ctx, registry }, page.id);
    assert.match(warnings.join(), /unknown theme "broken"/);
    assert.match(html, /^<!doctype html>/);
});

test('options: sections take the page\'s and the theme\'s, but not local keys; a theme cannot choose the theme', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const theme = (name, files) => Promise.all(Object.entries(files).map(async ([file, text]) => {
        await fsp.mkdir(`${db.dir}/definitions/themes/${name}`, { recursive: true });
        await fsp.writeFile(`${db.dir}/definitions/themes/${name}/${file}`, text);
    }));
    await theme('tight', {
        'theme.yml': 'extends: default\noptions:\n  icv: { compact: true }\n  band: thin\nlocalOptions: [band]\n',
    });
    await theme('chooser', { 'theme.yml': 'extends: default\noptions:\n  icv: { theme: modern }\n' });
    const registry = await loadRegistry(db.dir);
    assert.match(registry.errors.join('\n'), /themes\/chooser: "options.icv.theme": a theme cannot choose the theme/);

    const page = await db.store.create('pages', { data: {
        type: '_cv',
        options: { icv: { theme: 'tight', class: 'wide' }, band: 'thick' },
        sections: [
            { title: 'A', blocks: [] },
            { title: 'B', options: { icv: { compact: false, class: 'mine' } }, blocks: [] },
        ],
    } });
    const { html, warnings } = renderPage({ ...db.ctx, registry }, page.id);
    assert.deepEqual(warnings.filter(w => !w.startsWith('definitions:')), ['page /options/icv: unknown key "class"'], 'a CV takes class only in sections');
    assert.match(html, /class="cv-section cv-section--1 cv-section--compact"/, 'compact from the theme\'s defaults; the page\'s class stays on the page');
    assert.match(html, /class="cv-section cv-section--2 mine"/, 'the section\'s own win');
});

test('a theme states the contract it follows, which a theme that extends it inherits', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const theme = name => `${db.dir}/definitions/themes/${name}`;
    for (const [name, yml] of [
        ['child', 'extends: modern\n'],
        ['plain', 'layout: ../default/layout.njk\nstyle: ../default/style.css\n'],
        ['future', 'extends: modern\ncontract: 9\n'],
        ['bad-contract', 'extends: modern\ncontract: one\n'],
    ]) {
        await fsp.mkdir(theme(name));
        await fsp.writeFile(`${theme(name)}/theme.yml`, yml);
    }
    const registry = await loadRegistry(db.dir);
    assert.equal(registry.pageTypes.get('_cv').contract, 1);
    assert.equal(registry.themes.get('_default').contract, 1);
    assert.equal(registry.themes.get('default').contract, 1);
    assert.equal(registry.themes.get('child').contract, 1);
    assert.equal(registry.themes.get('plain').contract, 0);
    assert.equal(registry.themes.get('future').contract, 9);
    assert.ok(!registry.themes.has('bad-contract'));
    const errors = registry.errors.join('\n');
    assert.match(errors, /themes\/future: "contract" 9 is newer than page type "_cv" defines \(1\)/);
    assert.match(errors, /themes\/bad-contract: "contract" must be a version number/);
});

test('a page type cannot define a contract newer than the app knows', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const dir = `${db.dir}/definitions/pages/letter`;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(`${dir}/type.yml`, 'name: Letter\ncontract: 2\n');
    const registry = await loadRegistry(db.dir);
    assert.equal(registry.pageTypes.get('letter').contract, 2);
    assert.match(registry.errors.join('\n'), /pages\/letter: "contract" 2 is newer than this app knows \(1\)/);
});

test('a theme is checked on a page that uses it, else another of its type, at its own sizes', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const modern = renderThemeSample(db.ctx, 'modern');
    assert.deepEqual(modern.page, { id: 'parody-en-7xn4dq', title: db.store.get('pages', 'parody-en-7xn4dq').data.title });
    assert.match(modern.html, /<body class="cv theme-modern">/);

    const adjusted = await db.store.create('pages', { data: { type: '_cv', options: { icv: { theme: 'default', adjust: { fontSize: '7pt' } } }, sections: [] } });
    const sample = renderThemeSample(db.ctx, 'default');
    assert.equal(sample.page.id, [adjusted.id, 'default-en-3fr8ws'].sort()[0]);
    assert.doesNotMatch(sample.html, /options\.icv\.adjust/, "the page's own sizes are left out");

    const other = renderThemeSample(db.ctx, '_default');
    assert.match(other.html, /<body class="cv theme-_default">/, 'a theme no page uses is laid out on another of its type');

    assert.throws(() => renderThemeSample(db.ctx, 'ghost'), /no theme "ghost"/);

    const pageType = `${db.dir}/definitions/pages/letter`;
    await fsp.mkdir(pageType, { recursive: true });
    await fsp.writeFile(`${pageType}/type.yml`, 'name: Letter\n');
    const letter = `${db.dir}/definitions/themes/letter`;
    await fsp.mkdir(letter);
    await fsp.writeFile(`${letter}/theme.yml`, 'pageType: letter\nlayout: ../default/layout.njk\nstyle: ../default/style.css\n');
    const registry = await loadRegistry(db.dir);
    assert.deepEqual(renderThemeSample({ ...db.ctx, registry }, 'letter'), { page: null, html: null, warnings: [] });
});
