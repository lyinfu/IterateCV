import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { tempDb } from './helpers.js';
import { adjustCss } from '../src/app/lib/adjust.js';
import { pageOptions } from '../src/app/lib/options.js';
import { renderPage } from '../src/app/lib/render.js';
import { loadRegistry } from '../src/app/lib/registry.js';

const page = icv => ({ type: '_cv', options: { icv }, sections: [] });

test("a page's sizes override the theme's properties, and the margin @page too", () => {
    const css = adjustCss({ fitPages: 1, fontSize: '9.5pt', lineHeight: 1.2, margin: '11mm 13mm', sectionGap: '3.5mm', blockGap: '1.8mm' });
    assert.match(css, /:root \{ --icv-font-size: 9\.5pt; --icv-line-height: 1\.2; --icv-page-margin: 11mm 13mm; --icv-section-gap: 3\.5mm; --icv-block-gap: 1\.8mm; \}/);
    assert.match(css, /@page \{ margin: 11mm 13mm; \}/);
    assert.doesNotMatch(adjustCss({ fontSize: '9pt' }), /@page/);
    assert.equal(adjustCss({ fitPages: 1 }), '');
    assert.equal(adjustCss(null), '');
    assert.equal(adjustCss(undefined), '');
});

test('sizes that are not plain lengths never reach the CSS, and the page check reports them', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const check = db.registry.pageTypeOf('_cv').check;
    const adjust = { fontSize: '9pt; } body { display: none', margin: '1mm 2mm 3mm 4mm 5mm', lineHeight: '1.2', blockGap: 'calc(1mm)', sectionGap: '-2mm', extra: 1 };
    assert.equal(adjustCss(adjust), '');
    const problems = check(page({ adjust })).join('\n');
    for (const key of ['fontSize', 'margin', 'lineHeight', 'blockGap', 'sectionGap']) {
        assert.match(problems, new RegExp(`/options/icv/adjust/${key}`));
    }
    assert.match(problems, /unknown key "extra"/);
    assert.deepEqual(check(page({ adjust: { fitPages: 2, fontSize: '0.9rem', margin: '10mm' } })), []);
    assert.deepEqual(check(page({ adjust: null })), []);
    const inSection = { type: '_cv', sections: [{ options: { icv: { adjust: { fontSize: '9pt' } } }, blocks: [] }] };
    assert.match(check(inSection).join('\n'), /\/sections\/0\/options\/icv: unknown key "adjust"/);
});

test("a page's sizes are its own: its sections do not take them", () => {
    const options = pageOptions(page({ adjust: { fontSize: '9pt' }, compact: true }), { local: { app: ['class'] } });
    assert.deepEqual(options.page.icv.adjust, { fontSize: '9pt' });
    assert.deepEqual(options.section({}).icv, { compact: true });
});

test("a rendered page carries its sizes after the theme's style", async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const { id } = await db.store.create('pages', { data: page({ theme: 'default', adjust: { fontSize: '9pt', margin: '10mm' } }) });
    const { html, warnings } = renderPage(db.ctx, id);
    assert.deepEqual(warnings, []);
    const theme = html.indexOf('--icv-font-size: 10pt');
    const own = html.indexOf("The page's own sizes");
    assert.ok(theme >= 0 && own > theme, 'the overrides come after the theme');
    assert.match(html, /--icv-font-size: 9pt;/);
    assert.match(html, /@page \{ margin: 10mm; \}/);
});

test('a theme with no contract renders the margin, and says the other sizes may not change', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const dir = `${db.dir}/definitions/themes/plain`;
    await fsp.mkdir(dir);
    await fsp.writeFile(`${dir}/theme.yml`, 'layout: ../default/layout.njk\nstyle: style.css\n');
    await fsp.writeFile(`${dir}/style.css`, 'body { font-size: 10pt; }');
    const registry = await loadRegistry(db.dir);
    const render = async adjust => renderPage({ ...db.ctx, registry }, (await db.store.create('pages', { data: page({ theme: 'plain', adjust }) })).id);

    const marginOnly = await render({ margin: '10mm' });
    assert.deepEqual(marginOnly.warnings, []);
    assert.match(marginOnly.html, /@page \{ margin: 10mm; \}/);

    const sized = await render({ fontSize: '9pt', blockGap: '1mm' });
    assert.deepEqual(sized.warnings, ['theme "plain" states no contract, so options.icv.adjust may not change fontSize, blockGap']);
});

test('a page type cannot set the sizes of its pages', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const dir = `${db.dir}/definitions/pages/letter`;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(`${dir}/type.yml`, 'name: Letter\noptions: { icv: { adjust: { fontSize: 9pt } } }\n');
    const registry = await loadRegistry(db.dir);
    assert.ok(!registry.pageTypes.has('letter'));
    assert.match(registry.errors.join('\n'), /pages\/letter: "options.icv.adjust": a page type cannot set the sizes of its pages/);
});

test('a theme cannot set the sizes of a page', async t => {
    const db = await tempDb();
    t.after(db.cleanup);
    const dir = `${db.dir}/definitions/themes/sized`;
    await fsp.mkdir(dir);
    await fsp.writeFile(`${dir}/theme.yml`, 'extends: default\noptions: { icv: { adjust: { fontSize: 9pt } } }\n');
    const registry = await loadRegistry(db.dir);
    assert.ok(!registry.themes.has('sized'));
    assert.match(registry.errors.join('\n'), /themes\/sized: "options.icv.adjust": a theme sets its sizes in its style/);
});
