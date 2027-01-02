import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { tempDb, writeUntilSeen } from './helpers.js';
import { Store } from '../src/app/lib/store.js';
import { Resolver } from '../src/app/lib/resolve.js';
import { renderPage } from '../src/app/lib/render.js';
import { refreshReferencesSource, withReferences } from '../src/app/lib/port.js';
import { checkDatabase } from '../src/app/lib/doctor.js';
import { dumpYaml } from '../src/app/lib/record.js';

test('the example database is clean and renders', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    assert.deepEqual(checkDatabase(db.ctx), []);
    const { html, warnings } = renderPage(db.ctx, 'default-en-3fr8ws');
    assert.deepEqual(warnings, []);
    assert.match(html, /<h1 class="cv-profile__name">Joseph Joestar<\/h1>/);
    assert.doesNotMatch(html, /\+44/, 'Mobile is overridden to empty in the page');
    assert.match(html, /Position: Vampire Containment Specialist/, 'variant inherits fields from its base');
    assert.match(html, /Foiled a global catastrophe|foiled a global catastrophe/);
    assert.doesNotMatch(html, /archiving previous wording/, 'hidden headings are left out');
    assert.match(html, /<strong>Core Modules<\/strong>: Breathing Fundamentals, /);
    assert.match(html, /Mar\. 1938 – Mar\. 1939/);
    assert.match(html, /Jan\. 2026 – Present/);
    // Sorted newest first: the inline 2026 job, then Stardust (1987), then Speedwagon (1938).
    const order = ['Another Company', 'Stardust Crusaders', 'Speedwagon Anti-Vampire'].map(s => html.indexOf(s));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(html, /<em>Fluent in Hamon breathing and dramatic poses.<\/em>/);
});

test('use chains, cycles and missing bases', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const resolver = new Resolver(db.store);
    const v = resolver.block('speedwagon-parody-5mz1rk');
    assert.equal(v.type, 'employment');
    assert.equal(v.fields.StartDate, '1938-03-01');
    assert.equal(v.fields.FormalName, "Dio's Diabolical Deeds Division");
    assert.deepEqual(v.chain, ['speedwagon-parody-5mz1rk', 'speedwagon-anti-vampire-programme-2hx8c5']);

    await db.store.create('blocks', { data: { use: '[[loop-b.icv]]' } }, { id: 'loop-a' });
    await db.store.create('blocks', { data: { use: '[[loop-a.icv]]' } }, { id: 'loop-b' });
    await db.store.create('blocks', { data: { use: '[[nowhere.icv]]' } }, { id: 'orphan' });
    assert.throws(() => resolver.block('loop-a'), /circle: loop-a -> loop-b -> loop-a/);
    assert.throws(() => resolver.block('orphan'), /uses "nowhere", which is not found/);
    const issues = checkDatabase(db.ctx).map(i => `${i.id}: ${i.message}`);
    assert.ok(issues.some(i => i.startsWith('orphan:')));
    assert.ok(issues.some(i => i.startsWith('loop-a:')));
});

test('a link without ".icv" names no record, and says how to write it', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.store.create('pages', { data: { type: '_cv', sections: [{ blocks: [{ use: '[[joseph-joestar-4k7m2q]]' }] }] } }, { id: 'bare' });
    await db.store.create('blocks', { data: { use: '[[joseph-joestar-4k7m2q.md]]' } }, { id: 'bare-base' });
    const issues = checkDatabase(db.ctx).map(i => `${i.id}: ${i.message}`).join('\n');
    assert.match(issues, /^bare: .*"use" links to "\[\[joseph-joestar-4k7m2q\]\]", which is not a record: links to records end with "\.icv"/m);
    assert.match(issues, /^bare-base: block "bare-base": "use" links to "\[\[joseph-joestar-4k7m2q\.md\]\]", which is not a record/m);
});

test('notes in the collections that are not records are reported', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.write('data/blocks/old.yml.md', '---\ntype: skill\n---\n');
    await db.write('data/blocks/plain.md', '');
    await db.write('data/blocks/.hidden.md', '');
    await db.write('data/blocks/image.png', '');
    const issues = checkDatabase(db.ctx).map(i => `${i.level} ${i.collection}: ${i.message}`);
    assert.deepEqual(issues, [
        'warning blocks: old.yml.md is not read: record files end with .icv.md',
        'warning blocks: plain.md is not read: record files end with .icv.md',
    ]);
});

test('schema problems and broken entries are warnings, not failures', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = await db.store.create('pages', {
        data: {
            type: '_cv',
            sections: [{
                title: 'X',
                blocks: [
                    { type: 'employment', fields: { StartDate: 'soon' } },
                    { use: '[[missing.icv]]' },
                    { raw: 'a', type: 'skill' },
                    { type: 'nonsense' },
                ],
            }],
        },
    }, { idHint: 'broken' });
    const { html, warnings } = renderPage(db.ctx, page.id);
    const text = warnings.join('\n');
    assert.match(text, /must have required property 'FormalName'/);
    assert.match(text, /StartDate must match format "partial-date"/);
    assert.match(text, /block "missing" not found/);
    assert.match(text, /"raw" cannot be combined/);
    assert.match(text, /unknown type "nonsense"/);
    assert.equal((html.match(/class="cv-error"/g) ?? []).length, 3);
});

test('a standalone page renders without its blocks', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const id = 'default-en-3fr8ws';
    const before = renderPage(db.ctx, id).html;
    const { data, warnings } = withReferences(db.store, db.store.get('pages', id).data);
    assert.deepEqual(warnings, []);
    assert.ok(data.references['[[speedwagon-hamon-focus-7bqd3n.icv]]'].fields.FormalName, 'references are resolved through use');
    assert.equal(Object.keys(data).at(-1), 'references');

    // A fresh database holding only this page.
    const other = await tempDb();
    t.after(other.cleanup);
    for (const r of other.store.list('blocks')) {
        await other.store.remove('blocks', r.id, { rev: r.rev });
    }
    const copy = await other.store.create('pages', { data }, { id: 'standalone' });
    const result = renderPage(other.ctx, copy.id);
    assert.equal(result.html, before.replace('default-en-3fr8ws', 'standalone'));
    assert.ok(result.warnings.every(w => w.includes("using the page's reference copy")));
});

test('refreshing references keeps comments and flags out-of-date copies', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const id = 'default-en-3fr8ws';
    let page = db.store.get('pages', id);
    const { yaml } = refreshReferencesSource(db.store, page);
    page = await db.store.update('pages', id, { yaml }, { rev: page.rev });
    assert.match(page.yaml, /^type: _cv\ntitle: /, 'the part above references is kept as written');
    assert.match(page.yaml, /remarks: Written in the page rather than kept as a block\./);
    assert.deepEqual(renderPage(db.ctx, id).warnings, []);

    const block = db.store.get('blocks', 'statement-9tq3vx');
    await db.store.update('blocks', block.id, { data: { ...block.data, content: ['changed'] } }, { rev: block.rev });
    assert.match(renderPage(db.ctx, id).warnings.join(), /reference copy of "statement-9tq3vx" is out of date/);
});

test('writes: exclusive create, rev checks, atomic replace keeps the body', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const created = await db.store.create('blocks', { data: { type: 'skill', content: ['x'] } }, { idHint: 'Skill' });
    assert.match(created.id, /^skill-[0-9a-z]{6}$/);
    await assert.rejects(db.store.create('blocks', { data: {} }, { id: created.id }), { status: 409 });

    // Someone edits the file outside the app.
    await fsp.writeFile(created.path, '---\ntype: skill\ncontent: [y]\n---\nmy notes\n');
    await assert.rejects(db.store.update('blocks', created.id, { data: { type: 'skill' } }, { rev: created.rev }),
        e => e.status === 409 && e.details.data.content[0] === 'y');
    const fresh = db.store.get('blocks', created.id);
    const updated = await db.store.update('blocks', created.id, { yaml: 'type: skill # kept\ncontent: [z]' }, { rev: fresh.rev });
    assert.equal(await fsp.readFile(updated.path, 'utf8'), '---\ntype: skill # kept\ncontent: [z]\n---\nmy notes\n');
    await assert.rejects(db.store.update('blocks', created.id, { yaml: 'a: [' }, { rev: updated.rev }), /invalid YAML/);
    const leftovers = (await fsp.readdir(`${db.dir}/data/blocks`)).filter(f => f.startsWith('.'));
    assert.deepEqual(leftovers, []);
});

test('the watcher picks up edits made outside the app', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    db.store.watch();
    let event;
    db.store.on('change', e => e.id === 'outside' && (event = e));
    const text = `---\n${dumpYaml({ type: 'skill', content: ['hi'] })}---\n`;
    await writeUntilSeen(() => db.write('data/blocks/outside.icv.md', text), () => event);
    assert.equal(event.deleted, false);
    assert.deepEqual(db.store.get('blocks', 'outside').data.content, ['hi']);
});

test('a broken file loads with an error instead of stopping the database', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.write('data/blocks/bad.icv.md', '---\nfields: [unclosed\n---\n');
    const store = await new Store(db.dir).load();
    assert.ok(store.get('blocks', 'bad').error);
    assert.equal(store.list('blocks').length, db.store.list('blocks').length + 1);
});

test('a broken file keeps its whole text as the source, so it can be seen and repaired', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const broken = {
        'bad-yaml': '---\nfields: [unclosed\n---\nMy notes\n',
        'no-closing-line': '---\ntype: skill\ncontent: [a]\n',
        'not-a-mapping': '---\n- a\n- b\n---\n',
    };
    for (const [id, text] of Object.entries(broken)) {
        await db.write(`data/blocks/${id}.icv.md`, text);
    }
    const store = await new Store(db.dir).load();
    for (const [id, text] of Object.entries(broken)) {
        const record = store.get('blocks', id);
        assert.ok(record.error, id);
        assert.equal(record.yaml, text, id);
        assert.deepEqual(record.data, {}, id);
    }

    // Once the file is fixed on disk, the source is the frontmatter alone again.
    await db.write('data/blocks/bad-yaml.icv.md', '---\nfields: [closed]\n---\nMy notes\n');
    await store.load();
    const fixed = store.get('blocks', 'bad-yaml');
    assert.equal(fixed.error, null);
    assert.equal(fixed.yaml, 'fields: [closed]');
    assert.equal(fixed.body, 'My notes\n');
});

// The source of a broken file includes the "---" lines and the body.
test('a broken file can be repaired by saving its corrected source', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.write('data/blocks/bad-yaml.icv.md', '---\ntype: skill\ncontent: [a\n---\nMy notes\n');
    await db.write('data/blocks/no-closing-line.icv.md', '---\ntype: skill\ncontent: [a]\n');
    const store = await new Store(db.dir).load();
    const repair = async (id, fix) => {
        const { yaml, rev } = store.get('blocks', id);
        return store.update('blocks', id, { yaml: fix(yaml) }, { rev });
    };
    await t.test('correcting the YAML keeps the data and the body', async () => {
        const saved = await repair('bad-yaml', yaml => yaml.replace('[a', '[a]'));
        assert.deepEqual(saved.data, { type: 'skill', content: ['a'] });
        assert.equal(saved.body, 'My notes\n');
    });
    await t.test('saving without a closing line does not lose the data', async () => {
        const saved = await repair('no-closing-line', yaml => yaml);
        assert.deepEqual(saved.data, { type: 'skill', content: ['a'] });
    });
    await t.test('bare frontmatter keeps the body of the broken file', async () => {
        await db.write('data/blocks/bare.icv.md', '---\ntype: [\n---\nMy notes\n');
        await store.load();
        const saved = await repair('bare', () => 'type: skill');
        assert.equal(saved.text, '---\ntype: skill\n---\nMy notes\n');
    });
    await t.test('text that is still broken is refused and the file is left alone', async () => {
        await db.write('data/blocks/still-bad.icv.md', '---\ntype: [\n---\nMy notes\n');
        await store.load();
        await assert.rejects(repair('still-bad', yaml => yaml), /invalid YAML/);
        assert.equal(await fsp.readFile(store.filePath('blocks', 'still-bad'), 'utf8'), '---\ntype: [\n---\nMy notes\n');
    });
    await t.test('an opening line typed into a healthy record does not lose its body', async () => {
        await db.write('data/blocks/healthy.icv.md', '---\ntype: skill\n---\nMy notes\n');
        await store.load();
        const saved = await repair('healthy', yaml => `---\n${yaml}`);
        assert.equal(saved.text, '---\ntype: skill\n---\nMy notes\n');
    });
});

test('db.yaml format is checked', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    await db.write('db.yaml', 'format: 99\n');
    await assert.rejects(new Store(db.dir).load(), /newer than this app supports/);
});

test('pages: type, options and unknown keys', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    assert.match(db.store.get('pages', 'default-en-3fr8ws').path, /data\/pages\/default-en-3fr8ws\.icv\.md$/);

    // A top-level theme is reported; options.theme picks the theme.
    const old = await db.store.create('pages', {
        data: { type: '_cv', theme: 'modern', lang: 'en', options: { icv: { theme: 'nope' } }, sections: [] },
    }, { id: 'old-style' });
    const w = renderPage(db.ctx, old.id).warnings.join('\n');
    assert.match(w, /unknown key "theme"/);
    assert.doesNotMatch(w, /"lang"/, 'lang is a top-level key');
    assert.match(w, /unknown theme "nope"/);

    await db.store.create('pages', { data: { type: 'letter', sections: [] } }, { id: 'a-letter' });
    assert.throws(() => renderPage(db.ctx, 'a-letter'), /type "letter", which cannot be rendered/);

    await db.store.create('pages', { data: { sections: [] } }, { id: 'untyped' });
    const issues = checkDatabase(db.ctx).map(i => `${i.id}: ${i.message}`).join('\n');
    assert.match(issues, /untyped: page \/ must have required property 'type'/);
    assert.match(issues, /a-letter: .*cannot be rendered/);
});

test('remarks are notes: never inherited, rendered or copied', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const resolver = new Resolver(db.store);
    assert.ok(db.store.get('blocks', 'speedwagon-anti-vampire-programme-2hx8c5').data.remarks);
    assert.equal(resolver.block('speedwagon-anti-vampire-programme-2hx8c5').remarks, undefined);
    assert.equal(resolver.block('speedwagon-hamon-focus-7bqd3n').remarks, undefined);
    const { html } = renderPage(db.ctx, 'default-en-3fr8ws');
    assert.doesNotMatch(html, /Written in the page|phone number|everyday CV|Variants use this block/);
    const { data } = withReferences(db.store, db.store.get('pages', 'default-en-3fr8ws').data);
    assert.doesNotMatch(JSON.stringify(data.references), /remarks/);
    assert.equal(data.remarks, db.store.get('pages', 'default-en-3fr8ws').data.remarks, "the page's own remarks stay");
});

test('settings: excluded fields and types are left out of reference copies', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = db.store.get('pages', 'parody-en-7xn4dq');
    const { data } = withReferences(db.store, page.data);
    const profile = data.references['[[joseph-joestar-4k7m2q.icv]]'];
    assert.equal(profile.fields.Mobile, undefined, 'Mobile is excluded in every type');
    assert.equal(profile.fields.Address, undefined, 'profile.Address is excluded');
    assert.equal(profile.fields.Email, 'joseph.joestar@hamonmail.com');

    const excluded = withReferences(db.store, { ...page.data, settings: { references: { exclude: { types: ['profile'] } } } }).data;
    assert.equal(excluded.references['[[joseph-joestar-4k7m2q.icv]]'], undefined);
    assert.ok(excluded.references['[[speedwagon-parody-5mz1rk.icv]]']);

    // Saved with the copies, the page is up to date: excluded fields don't count as differences.
    await db.store.update('pages', page.id, { data }, { rev: page.rev });
    assert.deepEqual(renderPage(db.ctx, page.id).warnings, []);
});

test('lang: the page, then the app default, then English', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const sections = [{ blocks: [{ use: '[[speedwagon-hamon-focus-7bqd3n.icv]]' }] }];
    await db.store.create('pages', { data: { type: '_cv', lang: 'zh', sections } }, { id: 'zh-page' });
    await db.store.create('pages', { data: { type: '_cv', sections } }, { id: 'no-lang' });

    const zh = renderPage(db.ctx, 'zh-page').html;
    assert.match(zh, /<html lang="zh" dir="ltr">/);
    assert.match(zh, /1938\.03 – 1939\.03/, "zh date format from locale.yml");
    assert.match(zh, /职位: Vampire Containment Specialist/, "the type's own zh label");

    const zhDefault = renderPage({ ...db.ctx, config: { general: { defaultLang: 'zh' } } }, 'no-lang').html;
    assert.match(zhDefault, /<html lang="zh"[ >]/, 'a page without lang uses the app default');
    assert.match(renderPage(db.ctx, 'no-lang').html, /<html lang="en"[ >]/);

    // A label missing in the page's language falls back to the default language, then English.
    assert.deepEqual(db.registry.labels('employment', 'fr', 'zh').present, '至今');
    assert.deepEqual(db.registry.labels('employment', 'fr', 'en').present, 'Present');
    assert.deepEqual(db.registry.labels('employment', 'zh', 'en').present, '至今');
});

test('render: with markEntries, each entry says where it is written, also in a sorted section', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const marked = renderPage(db.ctx, 'default-en-3fr8ws', { markEntries: true }).html;
    const places = [...marked.matchAll(/data-entry="(\d+:\d+)"/g)].map(m => m[1]);
    assert.deepEqual(places.slice(2, 5), ['2:2', '2:1', '2:0'], 'EXPERIENCE renders newest first');
    assert.equal(places.length, 13, 'every entry, raw Markdown included');
    assert.match(marked, /<div class="cv-block cv-block--raw" data-entry="5:3">/);
    assert.match(marked, /data-id="speedwagon-hamon-focus-7bqd3n" data-entry="2:0"/);
    assert.doesNotMatch(renderPage(db.ctx, 'default-en-3fr8ws').html, /data-entry/, 'only when asked');
});

test('render: an entry that cannot be rendered keeps its marker on the error box', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const page = await db.store.create('pages', { data: { type: '_cv', title: 'P', sections: [{ blocks: [{ use: '[[nowhere.icv]]' }, { type: 'no-such-type' }] }] } });
    const { html } = renderPage(db.ctx, page.id, { markEntries: true });
    assert.equal([...html.matchAll(/class="cv-error" data-entry="0:(\d)"/g)].length, 2);
});
