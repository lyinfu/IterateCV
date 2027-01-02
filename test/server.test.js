import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDb, writeUntilSeen } from './helpers.js';
import { APP_FILES, startServer } from '../src/app/lib/server.js';

async function serve(t, settings = {}) {
    const db = await tempDb();
    const { server, port } = await startServer({ general: { dataDir: db.dir, port: 0, defaultTheme: 'default', defaultLang: 'fr' }, ...settings });
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(r => server.close(r));
        await db.cleanup();
    });
    const base = `http://127.0.0.1:${port}`;
    const call = async (path, { method = 'GET', body } = {}) => {
        const res = await fetch(base + path, {
            method,
            headers: body ? { 'content-type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
        const type = res.headers.get('content-type') ?? '';
        return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
    };
    return { db, port, call };
}

// The Pages view of a render gets a new nonce each time; otherwise it is the same document.
const withoutNonces = body => body.replaceAll(/nonce="[^"]+"/g, '');

test('API: list, read, preview, create, update with conflicts, port, render', async t => {
    const { call } = await serve(t);

    assert.match((await call('/')).body, /<title>IterateCV<\/title>/);
    assert.match((await call('/builder.js')).body, /export function mountBuilder/);
    assert.match((await call('/context-menu.js')).body, /export function showContextMenu/);
    assert.match((await call('/writer.js')).body, /export function mountWriter/);
    assert.match((await call('/content-markdown.js')).body, /export function markdownToContent/);
    assert.match((await call('/top-level-key.js')).body, /export function spliceTopLevelKey/);
    assert.match((await call('/line-diff.js')).body, /export function diffLines/);
    assert.match((await call('/review.js')).body, /export function reviewChanges/);
    assert.match((await call('/diff-view.js')).body, /export function diffView/);
    assert.match((await call('/section-lines.js')).body, /export function locate/);
    assert.match((await call('/vendor/js-yaml.mjs')).body, /export \{|export default/);
    const paged = await call('/vendor/paged.polyfill.js');
    assert.equal(paged.status, 200);
    assert.match(paged.body, /PagedPolyfill/);
    assert.match((await call('/paged-preview.js')).body, /window\.PagedConfig/);
    assert.match((await call('/preview-overlay.js')).body, /globalThis\.previewOverlay = /);
    assert.match((await call('/preview-frame.js')).body, /globalThis\.previewFrame = /);
    const definitions = (await call('/api/definitions')).body;
    assert.deepEqual(definitions.types.filter(x => !x.builtIn).map(x => x.id), ['award', 'education', 'employment', 'profile', 'skill', 'statement']);
    assert.ok(definitions.types.some(x => x.id === '_work' && x.builtIn), 'and the app\'s own');
    assert.equal(definitions.defaultLang, 'fr');

    const blocks = (await call('/api/data/blocks')).body;
    const variant = blocks.find(b => b.id === 'speedwagon-parody-5mz1rk');
    assert.equal(variant.type, 'employment', 'variants list the type they inherit');

    const base = (await call('/api/data/blocks/speedwagon-anti-vampire-programme-2hx8c5')).body;
    assert.deepEqual(base.usedBy.blocks.sort(), ['speedwagon-hamon-focus-7bqd3n', 'speedwagon-parody-5mz1rk']);

    // An unsaved draft of a block changes the page preview.
    const draft = base.yaml.replace('Mexico', 'Mexico').replace('Speedwagon Anti-Vampire Programme', 'Draft Name');
    const preview = (await call('/api/preview', {
        method: 'POST',
        body: { page: 'default-en-3fr8ws', draft: { collection: 'blocks', id: base.id, yaml: draft } },
    })).body;
    assert.match(preview.html, /Draft Name/);

    const created = await call('/api/data/blocks', { method: 'POST', body: { data: { type: 'skill', content: ['a'] }, idHint: 'New Skill' } });
    assert.equal(created.status, 201);
    const id = created.body.id;
    const ok = await call(`/api/data/blocks/${id}`, { method: 'PUT', body: { yaml: 'type: skill\ncontent: [b]', rev: created.body.rev } });
    assert.equal(ok.status, 200);
    const stale = await call(`/api/data/blocks/${id}`, { method: 'PUT', body: { yaml: 'type: skill', rev: created.body.rev } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.details.rev, ok.body.rev);

    // Refreshing references is planned, reviewed, then applied as a change set.
    const plan = (await call('/api/plans/refresh-references', { method: 'POST', body: { page: 'parody-en-7xn4dq' } })).body;
    assert.deepEqual(plan.changes.map(c => [c.op, c.id]), [['update', 'parody-en-7xn4dq']]);
    const applied = await call('/api/changes', { method: 'POST', body: { changes: plan.changes } });
    assert.deepEqual(applied.body.applied.map(a => a.id), ['parody-en-7xn4dq']);
    assert.match((await call('/api/data/pages/parody-en-7xn4dq')).body.yaml, /\nreferences:/);
    assert.equal((await call('/api/changes', { method: 'POST', body: { changes: plan.changes } })).status, 409);
    assert.equal((await call('/api/plans/nothing', { method: 'POST', body: {} })).status, 404);
    const extract = (await call('/api/plans/extract-block', { method: 'POST', body: { page: 'parody-en-7xn4dq', section: 1, entry: 1, title: 'Stardust, short' } })).body;
    assert.deepEqual(extract.changes.map(c => c.op), ['create', 'update']);
    assert.match(extract.changes[0].id, /^stardust-short-[0-9a-z]{6}$/);
    assert.equal((await call('/api/plans/extract-block', { method: 'POST', body: { page: 'parody-en-7xn4dq', section: 1, entry: 0 } })).status, 400);
    const push = (await call('/api/plans/push-block', { method: 'POST', body: { block: 'speedwagon-parody-5mz1rk' } })).body;
    assert.deepEqual(push.changes.map(c => [c.op, c.id]), [['update', 'parody-en-7xn4dq'], ['delete', 'speedwagon-parody-5mz1rk']]);
    assert.equal((await call('/api/plans/push-block', { method: 'POST', body: { block: 'nothing' } })).status, 404);

    const withCopies = (await call('/api/plans/refresh-references', { method: 'POST', body: { page: 'default-en-3fr8ws' } })).body;
    assert.match(withCopies.changes[0].yaml, /references:/);
    assert.equal((await call('/api/plans/remove-references', { method: 'POST', body: { page: 'default-en-3fr8ws' } })).status, 400, 'none to remove');

    const cv = await call('/api/data/pages', { method: 'POST', body: { data: { type: '_cv', title: 'New CV', sections: [] } } });
    assert.equal(cv.status, 201);

    // Ids from titles in any script, else from the record's type.
    const zh = await call('/api/data/pages', { method: 'POST', body: { data: { type: '_cv', title: '约瑟夫·乔斯达 简历', sections: [] } } });
    assert.match(zh.body.id, /^约瑟夫-乔斯达-简历-[0-9a-z]{6}$/);
    assert.match((await call(`/api/data/pages/${encodeURIComponent(zh.body.id)}`)).body.data.title, /简历/);
    assert.match((await call(`/render/${encodeURIComponent(zh.body.id)}`)).body, /<title>约瑟夫·乔斯达 简历<\/title>/);
    const untitledPage = await call('/api/data/pages', { method: 'POST', body: { data: { type: '_cv', sections: [] } } });
    assert.match(untitledPage.body.id, /^cv-[0-9a-z]{6}$/);
    const skill = await call('/api/data/blocks', { method: 'POST', body: { yaml: 'type: skill\ncontent: ["🚀"]' } });
    assert.match(skill.body.id, /^skill-[0-9a-z]{6}$/);
    const inherited = await call('/api/data/blocks', { method: 'POST', body: { data: { use: '[[stardust-crusaders-expedition-8wd4ph.icv]]' } } });
    assert.match(inherited.body.id, /^employment-[0-9a-z]{6}$/, 'a variant is named after the type it inherits');
    const dupZh = await call(`/api/data/pages/${encodeURIComponent(zh.body.id)}/duplicate`, { method: 'POST', body: { title: '✨' } });
    assert.match(dupZh.body.id, /^cv-[0-9a-z]{6}$/);

    // Duplicate: same file under a new id, only the title changes.
    const page = (await call('/api/data/pages/default-en-3fr8ws')).body;
    const dupPage = await call('/api/data/pages/default-en-3fr8ws/duplicate', { method: 'POST', body: {} });
    assert.equal(dupPage.status, 201);
    assert.match(dupPage.body.id, /^joseph-joestar-default-en-copy-[0-9a-z]{6}$/);
    assert.equal(dupPage.body.data.title, 'Joseph Joestar — Default (EN) (copy)');
    const createdIn = yaml => yaml.match(/\n {2}created: "([^"]+)"/)?.[1];
    assert.equal(dupPage.body.yaml, page.yaml
        .replace('title: Joseph Joestar — Default (EN)', 'title: Joseph Joestar — Default (EN) (copy)')
        .replace(createdIn(page.yaml), createdIn(dupPage.body.yaml)), 'the same, but for its title and its own created time');
    assert.ok(createdIn(dupPage.body.yaml) > createdIn(page.yaml));
    // A block without a title gets one, at the top; the body is kept.
    const dupBlock = await call('/api/data/blocks/speedwagon-anti-vampire-programme-2hx8c5/duplicate', { method: 'POST', body: { title: 'Speedwagon, again' } });
    assert.match(dupBlock.body.yaml, /^title: Speedwagon, again\nremarks: /);
    assert.equal(dupBlock.body.data.fields.StartDate, '1938-03-01');
    assert.equal((await call('/api/data/blocks/nothing/duplicate', { method: 'POST', body: {} })).status, 404);

    const html = await call('/render/default-en-3fr8ws');
    assert.match(html.body, /^<!doctype html>/);
    assert.doesNotMatch(html.body, /paged\.polyfill/);
    const pagedRender = await call('/render/default-en-3fr8ws?pages&print');
    const nonce = /<script nonce="([^"]+)" src="\/paged-preview\.js"><\/script><script nonce="\1" src="\/vendor\/paged\.polyfill\.js"><\/script><\/head>/.exec(pagedRender.body)?.[1];
    assert.ok(nonce);
    assert.match(pagedRender.headers.get('content-security-policy'), new RegExp(`script-src 'nonce-${nonce.replace(/[+/]/g, '\\$&')}'`));
    // The sidebar menu's Pages view: the same document, as paged-preview.js reads `print` in the browser, with a nonce of its own.
    const pagesView = await call('/render/default-en-3fr8ws?pages');
    assert.equal(withoutNonces(pagesView.body), withoutNonces(pagedRender.body));
    assert.notEqual(pagesView.body, pagedRender.body);
    // HTML from records runs sandboxed, in an origin of its own, so it cannot reach the API; none of its scripts run.
    for (const rendered of [html, pagedRender, await call('/render/block/speedwagon-parody-5mz1rk')]) {
        const policy = rendered.headers.get('content-security-policy') ?? '';
        assert.match(policy, /\bsandbox allow-scripts allow-modals\b/);
        assert.doesNotMatch(policy, /allow-same-origin/);
        assert.match(policy, /connect-src 'none'/);
        assert.match(policy, /script-src '(none|nonce-[^']+)'/);
    }
    assert.match(html.headers.get('content-security-policy'), /script-src 'none'/, 'a sheet runs no scripts');
    assert.equal((await call('/api/definitions')).headers.get('content-security-policy'), null, 'the app itself is not sandboxed');

    assert.equal((await call('/api/data/blocks/..%2Fdb')).status, 404);
    assert.equal((await call('/api/data/..%2F..')).status, 400);
    assert.deepEqual((await call('/api/doctor')).body.issues, []);
});

test('API: a block previews with its whole family, the open one marked, drafts included', async t => {
    const { call } = await serve(t);
    const preview = async (block, draft) => (await call('/api/preview', {
        method: 'POST',
        body: { block, variants: true, ...(draft ? { draft: { collection: 'blocks', id: block, yaml: draft } } : {}) },
    })).body;

    const family = await preview('speedwagon-parody-5mz1rk');
    assert.deepEqual(family.variants.map(v => [v.id, v.depth]), [
        ['speedwagon-anti-vampire-programme-2hx8c5', 0],
        ['speedwagon-hamon-focus-7bqd3n', 1],
        ['speedwagon-parody-5mz1rk', 1],
    ]);
    assert.deepEqual(family.variants[1].pages.map(p => p.id), ['default-en-3fr8ws']);
    assert.equal((family.html.match(/class="cv-section [^"]*cv-variant--open/g) ?? []).length, 1);
    assert.match(family.html, /\.cv-variant \{ opacity: 0\.65; \}/, 'the config default applies when the setting is left out');
    assert.match(family.html, /Ultimate Evil Scheme Coordinator/);
    assert.match(family.html, /deployed Hamon techniques/);

    const moved = await preview('speedwagon-parody-5mz1rk', 'title: Moved\nuse: "[[stardust-crusaders-expedition-8wd4ph.icv]]"\n');
    assert.ok(moved.variants.some(v => v.id === 'stardust-crusaders-expedition-8wd4ph' && v.depth === 0));
    assert.ok(!moved.variants.some(v => v.id === 'speedwagon-hamon-focus-7bqd3n'));

    const alone = await call('/api/preview', { method: 'POST', body: { block: 'speedwagon-parody-5mz1rk' } });
    assert.equal(alone.body.variants, undefined);

    const savedAlone = await call('/render/block/speedwagon-parody-5mz1rk');
    assert.match(savedAlone.body, /Ultimate Evil Scheme Coordinator/);
    assert.doesNotMatch(savedAlone.body, /deployed Hamon techniques/);
    const savedFamily = await call('/render/block/speedwagon-parody-5mz1rk?variants&pages&print');
    assert.match(savedFamily.body, /deployed Hamon techniques/);
    assert.match(savedFamily.body, /<script nonce="[^"]+" src="\/paged-preview\.js"><\/script>/);
    assert.equal(withoutNonces((await call('/render/block/speedwagon-parody-5mz1rk?variants&pages')).body), withoutNonces(savedFamily.body));
    assert.equal((await call('/render/block/no-such-block')).status, 404);

    const gone = await preview('deleted-elsewhere-1abc23', 'title: Gone\nuse: "[[speedwagon-anti-vampire-programme-2hx8c5.icv]]"\ncontent: [Only in the editor]\n');
    assert.equal(gone.variants, undefined, 'a block whose file is gone has no family to show');
    assert.match(gone.warnings[0], /file no longer exists/);
    assert.match(gone.html, /Only in the editor/);
});

test('API: a preview names the records it was rendered from', async t => {
    const { call } = await serve(t);
    const preview = async body => (await call('/api/preview', { method: 'POST', body })).body;

    const page = await preview({ page: 'default-en-3fr8ws' });
    assert.ok(page.deps.includes('pages/default-en-3fr8ws'));
    assert.ok(page.deps.includes('blocks/speedwagon-hamon-focus-7bqd3n'), 'a block the page uses');
    assert.ok(page.deps.includes('blocks/speedwagon-anti-vampire-programme-2hx8c5'), 'the base of a block the page uses');
    assert.ok(!page.deps.includes('blocks/speedwagon-parody-5mz1rk'), 'a variant the page does not use');

    // A draft of another file stands in for its saved file, as when the preview is pinned.
    const draft = 'title: Pinned Draft\nuse: "[[speedwagon-anti-vampire-programme-2hx8c5.icv]]"\ncontent: [Typed while pinned]\n';
    const pinned = await preview({ page: 'default-en-3fr8ws', draft: { collection: 'blocks', id: 'speedwagon-hamon-focus-7bqd3n', yaml: draft } });
    assert.match(pinned.html, /Typed while pinned/);

    const family = await preview({ block: 'speedwagon-parody-5mz1rk', variants: true });
    for (const member of ['speedwagon-anti-vampire-programme-2hx8c5', 'speedwagon-hamon-focus-7bqd3n', 'speedwagon-parody-5mz1rk']) {
        assert.ok(family.deps.includes(`blocks/${member}`), member);
    }
    assert.ok(family.deps.includes('pages/*'), 'the notes list the pages that use each member');
    assert.ok(!family.deps.includes('blocks/joseph-joestar-4k7m2q'), 'blocks outside the family are looked at, not depended on');

    // An unsaved page stands in for its saved file in the notes on which pages use each member.
    const savedPage = (await call('/api/data/pages/default-en-3fr8ws')).body.yaml;
    const pageDraft = savedPage.replace(/^title: .*$/m, 'title: Draft Page').replace('speedwagon-hamon-focus-7bqd3n', 'speedwagon-parody-5mz1rk');
    const withPageDraft = await preview({ block: 'speedwagon-parody-5mz1rk', variants: true, draft: { collection: 'pages', id: 'default-en-3fr8ws', yaml: pageDraft } });
    const usedIn = id => withPageDraft.variants.find(v => v.id === id).pages.map(p => p.title);
    assert.ok(usedIn('speedwagon-parody-5mz1rk').includes('Draft Page'));
    assert.deepEqual(usedIn('speedwagon-hamon-focus-7bqd3n'), []);

    const marked = html => html.match(/class="cv-section [^"]*cv-variant--open[^"]*"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
    const focused = await preview({ block: 'speedwagon-parody-5mz1rk', variants: true, focus: 'speedwagon-hamon-focus-7bqd3n' });
    assert.match(marked(focused.html), /Hamon/);
    assert.equal(marked(focused.html), marked((await preview({ block: 'speedwagon-hamon-focus-7bqd3n', variants: true })).html));
    const outsider = await preview({ block: 'speedwagon-parody-5mz1rk', variants: true, focus: 'joseph-joestar-4k7m2q' });
    assert.equal(marked(outsider.html), marked(family.html), 'a block outside the family leaves the previewed one marked');
});

test('API: a block\'s change event names the block it uses', async t => {
    const { call, port } = await serve(t);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: controller.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const nextEvent = async () => {
        let text = '';
        for (;;) {
            text += decoder.decode((await reader.read()).value);
            const data = text.match(/^data: (.*)$/m);
            if (data) {
                return JSON.parse(data[1]);
            }
        }
    };
    await reader.read();
    const created = await call('/api/data/blocks', {
        method: 'POST',
        body: { yaml: 'title: Joining\nuse: "[[speedwagon-parody-5mz1rk.icv]]"\n' },
    });
    const event = await nextEvent();
    assert.equal(event.id, created.body.id);
    assert.equal(event.base, 'speedwagon-parody-5mz1rk');
});

test('API: writes need JSON, and other hosts are refused', async t => {
    const { call, port } = await serve(t);
    const res = await fetch(`http://127.0.0.1:${port}/api/data/blocks`, { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } });
    assert.equal(res.status, 415);
    const status = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/api/definitions', headers: { host: 'evil.example' } }, r => {
            r.resume();
            resolve(r.statusCode);
        }).on('error', reject);
    });
    assert.equal(status, 403);
    assert.equal((await call('/api/nothing')).status, 404);
});

test('API: a broken file is returned with its text and error', async t => {
    const { call, db } = await serve(t);
    const text = '---\ntype: skill\ncontent: [a\n---\nMy notes\n';
    let res;
    await writeUntilSeen(() => db.write('data/blocks/bad.icv.md', text), async () => {
        res = await call('/api/data/blocks/bad');
        return res.status === 200;
    });
    assert.ok(res.body.error);
    assert.equal(res.body.yaml, text);
    assert.deepEqual(res.body.data, {});
});

test('the app sandboxes the preview: never scripts together with same-origin access', async t => {
    const { call } = await serve(t);
    const { body } = await call('/preview.js');
    const frames = [...body.matchAll(/el\("iframe", \{([^}]*)\}/g)];
    assert.equal(frames.length, 1);
    assert.match(frames[0][1], /sandbox: PREVIEW_SANDBOX \}?$/);
    // Both modes run scripts in the frame, which talks to the app by messages only.
    assert.equal(body.match(/const PREVIEW_SANDBOX = "([^"]*)";/)[1], 'allow-scripts');

    // Every script of the app's own, as served; the vendored ones are not its code.
    const appDir = fileURLToPath(new URL('../src/app/', import.meta.url));
    const own = Object.entries(APP_FILES)
        .filter(([route, file]) => /\.m?js$/.test(route) && !path.relative(appDir, file).startsWith('..'));
    assert.ok(own.some(([route]) => route === '/sidebar.js') && own.some(([route]) => route === '/content-markdown.js'), 'lib/ files count');
    const sources = [['/', (await call('/')).body], ...await Promise.all(own.map(async ([route]) => [route, (await call(route)).body]))];
    for (const [route, source] of sources) {
        assert.doesNotMatch(source, /\.sandbox\s*=/, `${route}: the sandbox is set once, when the frame is made`);
        assert.doesNotMatch(source, /contentDocument|contentWindow\.document/, `${route}: the app never reaches into the frame`);
        // /print-set-page.js runs only in /print-set, sandboxed as a whole, so the sheets' frames it makes are too.
        if (route !== '/preview.js' && route !== '/print-set-page.js') {
            assert.doesNotMatch(source, /el\(\s*["']iframe["']|createElement\(\s*["']iframe["']/, `${route}: the preview makes the only frame`);
        }
    }
});

test('the app is served with the look settings in its head, defaults when left out', async t => {
    const defaults = (await (await serve(t)).call('/')).body;
    assert.doesNotMatch(defaults, /<!-- settings -->/);
    assert.match(defaults, /dataset\.theme = "auto"/);
    assert.match(defaults, /--writer-font-size: 15px; --writer-indent: 2; --writer-ink: var\(--ink\);/);

    const { call } = await serve(t, {
        ui: { theme: 'light' },
        writer: {
            fontFamily: 'Georgia, serif', fontSize: 18, indentSize: 6,
            light: { color: '#222', background: null },
            dark: { color: null, background: '#000' },
        },
    });
    const { body } = await call('/');
    assert.match(body, /dataset\.theme = "light"/);
    assert.match(body, /:root \{ --writer-font-family: Georgia, serif; --writer-font-size: 18px; --writer-indent: 6; --writer-ink: #222; --writer-bg: var\(--panel\); \}/);
    assert.match(body, /:root\.dark \{ --writer-ink: var\(--ink\); --writer-bg: #000; \}/);
});

test('the app\'s own files are served with the type their extension names', async t => {
    const { port } = await serve(t);
    const typeOf = async file => (await fetch(`http://127.0.0.1:${port}${file}`)).headers.get('content-type');
    assert.equal(await typeOf('/app.css'), 'text/css; charset=utf-8');
    assert.equal(await typeOf('/ui.js'), 'text/javascript; charset=utf-8');
    assert.equal(await typeOf('/vendor/js-yaml.mjs'), 'text/javascript; charset=utf-8', 'modules need a JavaScript type to load');
});

test('blob: SVGs are served with a policy that blocks scripts', async t => {
    const { db, port } = await serve(t);
    await fsp.mkdir(path.join(db.dir, 'blob'), { recursive: true });
    await db.write('blob/x.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await db.write('blob/x.png', 'png');
    const svg = await fetch(`http://127.0.0.1:${port}/blob/x.svg`);
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
    assert.match(svg.headers.get('content-security-policy'), /sandbox/);
    assert.match(svg.headers.get('content-security-policy'), /default-src 'none'/);
    const png = await fetch(`http://127.0.0.1:${port}/blob/x.png`);
    assert.equal(png.headers.get('content-security-policy'), null);
    assert.equal(png.headers.get('access-control-allow-origin'), null);
});

test('blob: fonts may be loaded from any origin, as a sandboxed rendered page has one of its own', async t => {
    const { db, port } = await serve(t);
    await fsp.mkdir(path.join(db.dir, 'blob', 'fonts'), { recursive: true });
    for (const name of ['x.woff', 'x.woff2', 'x.ttf', 'x.OTF']) {
        await db.write(`blob/fonts/${name}`, 'font');
        const font = await fetch(`http://127.0.0.1:${port}/blob/fonts/${name}`);
        assert.equal(font.headers.get('access-control-allow-origin'), '*', name);
    }
});

test('API: the preview marks a page\'s entries; a block\'s preview and saved pages have none', async t => {
    const { call } = await serve(t);
    const preview = async body => (await call('/api/preview', { method: 'POST', body })).body.html;
    assert.match(await preview({ page: 'default-en-3fr8ws' }), /data-entry="0:0"/);
    assert.doesNotMatch(await preview({ block: 'speedwagon-parody-5mz1rk', variants: true }), /data-entry/);
    assert.doesNotMatch((await call('/render/default-en-3fr8ws')).body, /data-entry/, 'Open in tab and print are left as they were');
});

test("API: a page previews with sizes to try, or at its theme's", async t => {
    const { call } = await serve(t);
    const draft = { collection: 'pages', id: 'default-en-3fr8ws', yaml: 'type: _cv\noptions:\n  icv: {theme: default, compact: true, adjust: {fontSize: 9pt}}\nsections: []\n' };
    const preview = async adjust => (await call('/api/preview', { method: 'POST', body: { page: 'default-en-3fr8ws', draft, ...adjust } })).body;
    assert.match((await preview({})).html, /--icv-font-size: 9pt;/);
    const tried = await preview({ adjust: { margin: '10mm' } });
    assert.match(tried.html, /@page \{ margin: 10mm; \}/);
    assert.doesNotMatch(tried.html, /--icv-font-size: 9pt;/);
    assert.deepEqual(tried.warnings, []);
    const theirs = await preview({ adjust: null });
    assert.doesNotMatch(theirs.html, /options\.icv\.adjust/);
    assert.match(theirs.html, /theme-default/, 'the other options are kept');
});

test('API: a theme renders a sample page to check it with, and the definitions carry contracts', async t => {
    const { call } = await serve(t);
    const { status, body } = await call('/api/themes/modern/sample');
    assert.equal(status, 200);
    assert.equal(body.page.id, 'parody-en-7xn4dq');
    assert.match(body.html, /<body class="cv theme-modern">/);
    assert.equal((await call('/api/themes/ghost/sample')).status, 404);
    const { themes, pageTypes } = (await call('/api/definitions')).body;
    assert.equal(themes.find(theme => theme.id === 'modern').contract, 1);
    assert.equal(pageTypes.find(type => type.id === '_cv').contract, 1);
});

test('Print set: pages printed together, a sandboxed document that names them in order', async t => {
    const { call } = await serve(t);

    const set = await call('/print-set?p=parody-en-7xn4dq&p=default-en-3fr8ws');
    assert.equal(set.status, 200);
    assert.match(set.body, /<title>Print set: Joseph Joestar — Parody \(EN\) \+ Joseph Joestar — Default \(EN\)<\/title>/);
    const members = JSON.parse(/<script type="application\/json" id="print-set-members">(.*?)<\/script>/.exec(set.body)[1]);
    assert.deepEqual(members, [
        { id: 'parody-en-7xn4dq', title: 'Joseph Joestar — Parody (EN)' },
        { id: 'default-en-3fr8ws', title: 'Joseph Joestar — Default (EN)' },
    ]);
    const nonce = /<script nonce="([^"]+)" src="\/print-set-page\.js" defer><\/script>/.exec(set.body)?.[1];
    assert.ok(nonce);
    const policy = set.headers.get('content-security-policy');
    assert.match(policy, /\bsandbox allow-scripts allow-modals\b/);
    assert.doesNotMatch(policy, /allow-same-origin/);
    assert.ok(policy.includes(`script-src 'nonce-${nonce}'`));
    assert.match((await call('/print-set-page.js')).body, /print-set-members/);

    assert.equal((await call('/print-set')).status, 400);
    assert.equal((await call('/print-set?p=default-en-3fr8ws&p=nothing')).status, 404);

    // Each sheet's frame is the page's Pages view: paged-preview.js reads `sheet` in the browser.
    const sheet = await call('/render/default-en-3fr8ws?pages&sheet=2');
    assert.equal(withoutNonces(sheet.body), withoutNonces((await call('/render/default-en-3fr8ws?pages')).body));
});
