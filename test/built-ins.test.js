import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDb } from './helpers.js';
import { renderPageData } from '../src/app/lib/render.js';
import { Resolver } from '../src/app/lib/resolve.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import fs from 'node:fs/promises';
import path from 'node:path';

const BLOCKS = [
    { type: '_basics', fields: { name: 'Joseph Joestar', label: 'Hamon user', email: 'jojo@example.com', phone: '+44 1', linkedin: 'in/jojo', mastodon: '@jojo', address: '1 Road', postalCode: 'NW1', city: 'London', countryCode: 'GB' } },
    { type: '_paragraph', content: ['First paragraph.', 'Second **one**.'] },
    { type: '_work', fields: { name: 'Speedwagon Foundation', position: 'Agent', location: 'New York', url: 'https://example.com', startDate: '1938-03', endDate: null }, content: ['Did things'] },
    { type: '_volunteer', fields: { organization: 'Red Stone Watch', position: 'Lookout', startDate: '1937', endDate: '1938' } },
    { type: '_education', fields: { institution: 'Hamon Academy', studyType: 'Diploma', area: 'Breathing', startDate: '1938', endDate: '1939', score: 'Distinction', courses: ['Ripple', 'Clackers'] } },
    { type: '_award', fields: { title: 'Ripple Hero', date: '1939-05', awarder: 'Lisa Lisa', summary: 'For bravery' } },
    { type: '_certificate', fields: { name: 'Hamon Level 3', date: '1939', issuer: 'Academy' } },
    { type: '_publication', fields: { name: 'On Pillar Men', publisher: 'SPW Press', releaseDate: '1940' } },
    { type: '_skill', fields: { name: 'Tricks', level: 'Master', keywords: ['bluffing', 'prediction'] } },
    { type: '_language', fields: { language: 'English', fluency: 'Native' } },
    { type: '_interest', fields: { name: 'Comedy', keywords: ['stand-up'] } },
    { type: '_reference', fields: { name: 'Lisa Lisa', reference: 'A fine student.' } },
    { type: '_project', fields: { name: 'Stardust Crusade', entity: 'SPW', type: 'expedition', startDate: '1987', roles: ['Leader'], keywords: ['travel'] }, content: ['Reached Cairo'] },
];

test('built-in block types render with the built-in theme, each matching its schema', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = { type: '_cv', options: { icv: { theme: '_default', sort: false } }, sections: [{ blocks: BLOCKS }] };
    const { html, warnings } = renderPageData({ ...db.ctx, resolver: new Resolver(db.store) }, 'p', page);
    assert.deepEqual(warnings, []);
    for (const part of [
        '<h1 class="cv-profile__name">Joseph Joestar</h1>',
        '<span class="cv-profile__profile cv-profile__profile--linkedin">in/jojo</span><span class="cv-profile__profile cv-profile__profile--mastodon">@jojo</span>',
        '<p class="cv-profile__address">1 Road, NW1 London, GB</p>',
        '<p class="cv-content">Second <strong>one</strong>.</p>',
        '<h3 class="cv-entry__title"><a href="https://example.com">Speedwagon Foundation</a></h3>',
        '<span class="cv-entry__dates">Mar. 1938 – Present</span>',
        '<p class="cv-entry__subtitle">Agent<span class="cv-entry__location">New York</span></p>',
        '<p class="cv-entry__degree">Diploma, Breathing</p>',
        '<p class="cv-entry__detail"><strong>Courses</strong>: Ripple, Clackers</p>',
        '<span class="cv-entry__dates">May. 1939</span>',
        '<p class="cv-entry__detail"><strong>Tricks</strong> (Master): bluffing, prediction</p>',
        '<p class="cv-entry__detail"><strong>English</strong>: Native</p>',
        '<blockquote class="cv-entry__summary">A fine student.</blockquote>',
        '<p class="cv-entry__detail"><strong>Roles</strong>: Leader</p>',
    ]) {
        assert.ok(html.includes(part), part);
    }
    assert.match(html, /<body class="cv theme-_default">/);
});

test('built-in block types: roles, labels in Chinese, and fields the Fields view edits', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const { registry } = db;
    assert.deepEqual(registry.rolesOf('_education'), { title: 'institution', start: 'startDate', end: 'endDate' });
    assert.deepEqual(registry.rolesOf('_publication'), { title: 'name', date: 'releaseDate' });
    assert.equal(registry.labels('_education', 'zh').courses, '课程');
    const kinds = Object.fromEntries(registry.types.get('_project').fields.fields.map(f => [f.name, f.kind]));
    assert.deepEqual([kinds.name, kinds.startDate, kinds.roles], ['text', 'date', 'list']);
    for (const type of [...registry.types.values()].filter(t => t.builtIn)) {
        const block = { type: type.id, ...structuredClone(type.skeleton) };
        assert.ok(Array.isArray(block.content), `${type.id}: a skeleton with content`);
    }
});

test('built-in block types follow the page\'s language, and report a date format with unquoted text', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const work = fields => ({ type: '_work', fields: { name: 'Fundación Speedwagon', position: 'Agente', ...fields } });
    const page = lang => ({ type: '_cv', lang, options: { icv: { theme: '_default', sort: false } }, sections: [{ blocks: [
        work({ startDate: '1938-03', endDate: null }),
        work({ startDate: null, endDate: null }),
        { type: '_education', fields: { institution: 'Academia Hamon', courses: ['Ondas'] } },
    ] }] });
    const ctx = { ...db.ctx, resolver: new Resolver(db.store) };
    const { html, warnings } = renderPageData(ctx, 'p', page('es'));
    assert.deepEqual(warnings, []);
    assert.ok(html.includes('<span class="cv-entry__dates">mar 1938 – Actualidad</span>'), 'month names and labels in Spanish');
    assert.ok(html.includes('<strong>Cursos</strong>: Ondas'));
    assert.equal(html.match(/<span class="cv-entry__dates">/g).length, 1, 'no dates, no dates line');

    await fs.writeFile(path.join(db.dir, 'definitions', 'locale.yml'), 'es:\n  dateFormat: "MMMM de yyyy"\n');
    const reloaded = { ...ctx, registry: await loadRegistry(db.dir) };
    const bad = renderPageData(reloaded, 'p', page('es'));
    assert.deepEqual(bad.warnings, [`an inline _work block (_work): date format "MMMM de yyyy": put text in single quotes, as 'de'`]);
});

test('the built-in theme sets the text direction from the page\'s language', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const ctx = { ...db.ctx, resolver: new Resolver(db.store) };
    const page = lang => ({ type: '_cv', lang, options: { icv: { theme: '_default' } }, sections: [] });
    assert.match(renderPageData(ctx, 'p', page('ar')).html, /<html lang="ar" dir="rtl">/);
    assert.match(renderPageData(ctx, 'p', page('en')).html, /<html lang="en" dir="ltr">/);
    assert.match(renderPageData(ctx, 'p', page('not a tag')).html, /dir="ltr"/, 'a tag Intl cannot read is left to right');
});
