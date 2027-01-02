// The local server: serves app.html, a JSON API over the database, rendered
// pages, and a stream of change events. It listens on localhost only.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, publicRecord } from './store.js';
import { loadRegistry } from './registry.js';
import { renderBlockPreview, renderPage, renderThemeSample, renderVariantsPreview } from './render.js';
import { printSetHtml } from './print-set.js';
import { BLOCKS, PAGES, Resolver, typeOfNew } from './resolve.js';
import { planRefreshReferences, planRemoveReferences } from './port.js';
import { applyChanges } from './changes.js';
import { planExtractBlock } from './extract.js';
import { planPushBlock } from './push.js';
import { checkDatabase } from './doctor.js';
import { archivedAt, parseYaml } from './record.js';
import { AppError, NotFoundError } from './errors.js';
import { isSafeName } from './ids.js';
import { parseLink } from './links.js';
import { duplicateRecord } from './duplicate.js';
import { archivedLinkNotes } from './archive.js';
import { markArchived, planArchive, planArchiveMany, planDelete, planReplaceBlock, retireCandidates } from './retire.js';
import { planUnlinkBlocks } from './unlink.js';
import { listTrash, purgeTrash, restoreFromTrash } from './trash.js';
import { appHtmlWithSettings } from './app-settings.js';
import { DEFAULT_PAGE_TYPE } from './pages.js';
import { roleValue } from './roles.js';

const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_HTML = path.join(APP_DIR, 'app.html');
// Paged.js's `exports` hide its dist files, so they are found from its entry point.
const PAGEDJS_DIST = path.join(path.dirname(fileURLToPath(import.meta.resolve('pagedjs'))), '..', 'dist');
// The scripts and styles app.html loads, by the path each is served at.
export const APP_FILES = {
    '/app.css': path.join(APP_DIR, 'app.css'),
    '/actions.js': path.join(APP_DIR, 'actions.js'),
    '/adjust.js': path.join(APP_DIR, 'lib', 'adjust.js'),
    '/builder.js': path.join(APP_DIR, 'builder.js'),
    '/context-menu.js': path.join(APP_DIR, 'context-menu.js'),
    '/cleanup.js': path.join(APP_DIR, 'cleanup.js'),
    '/compare.js': path.join(APP_DIR, 'compare.js'),
    '/content-markdown.js': path.join(APP_DIR, 'lib', 'content-markdown.js'),
    '/diff-view.js': path.join(APP_DIR, 'diff-view.js'),
    '/form.js': path.join(APP_DIR, 'form.js'),
    '/field-schema.js': path.join(APP_DIR, 'lib', 'field-schema.js'),
    '/line-diff.js': path.join(APP_DIR, 'lib', 'line-diff.js'),
    '/panels.js': path.join(APP_DIR, 'panels.js'),
    '/page-adjust.js': path.join(APP_DIR, 'page-adjust.js'),
    '/paged-preview.js': path.join(APP_DIR, 'paged-preview.js'),
    '/preview-overlay.js': path.join(APP_DIR, 'preview-overlay.js'),
    '/preview-frame.js': path.join(APP_DIR, 'preview-frame.js'),
    '/preview.js': path.join(APP_DIR, 'preview.js'),
    '/print-set.js': path.join(APP_DIR, 'lib', 'print-set.js'),
    '/print-set-page.js': path.join(APP_DIR, 'print-set-page.js'),
    '/print-set-tool.js': path.join(APP_DIR, 'print-set-tool.js'),
    '/record-filter.js': path.join(APP_DIR, 'lib', 'record-filter.js'),
    '/records.js': path.join(APP_DIR, 'records.js'),
    '/roles.js': path.join(APP_DIR, 'lib', 'roles.js'),
    '/options.js': path.join(APP_DIR, 'lib', 'options.js'),
    '/review.js': path.join(APP_DIR, 'review.js'),
    '/section-lines.js': path.join(APP_DIR, 'lib', 'section-lines.js'),
    '/shortcuts.js': path.join(APP_DIR, 'shortcuts.js'),
    '/shrink.js': path.join(APP_DIR, 'lib', 'shrink.js'),
    '/sidebar.js': path.join(APP_DIR, 'sidebar.js'),
    '/state.js': path.join(APP_DIR, 'state.js'),
    '/text-editor.js': path.join(APP_DIR, 'text-editor.js'),
    '/theme-check.js': path.join(APP_DIR, 'lib', 'theme-check.js'),
    '/themes-tool.js': path.join(APP_DIR, 'themes-tool.js'),
    '/top-level-key.js': path.join(APP_DIR, 'lib', 'top-level-key.js'),
    '/ui.js': path.join(APP_DIR, 'ui.js'),
    '/writer.js': path.join(APP_DIR, 'writer.js'),
    '/vendor/js-yaml.mjs': fileURLToPath(import.meta.resolve('js-yaml')), // its ESM build,
    '/vendor/paged.polyfill.js': path.join(PAGEDJS_DIST, 'paged.polyfill.js'),
};
/** The collection a plan names, pages or blocks. */
function recordCollection(body) {
    if (body?.collection !== PAGES && body?.collection !== BLOCKS) {
        throw new AppError('send "collection": pages or blocks');
    }
    return body.collection;
}

const MAX_BODY = 2 * 1024 * 1024;
// Operations that change several files: each plans a change set for review, applied by POST /api/changes.
const PLANNERS = {
    'refresh-references': (store, body) => planRefreshReferences(store, store.require(PAGES, String(body.page))),
    'remove-references': (store, body) => planRemoveReferences(store, store.require(PAGES, String(body.page))),
    'extract-block': (store, body, registry) => planExtractBlock(store, store.require(PAGES, String(body.page)), body, registry.rolesOf),
    'push-block': (store, body) => planPushBlock(store, store.require(BLOCKS, String(body.block))),
    archive: (store, body) => planArchive(store, store.require(recordCollection(body), String(body.id)), {
        archived: body.archived !== false, variants: body.variants !== false,
    }),
    'archive-many': (store, body) => planArchiveMany(store, (Array.isArray(body.records) ? body.records : []).map(r => ({ collection: recordCollection(r), id: r.id }))),
    delete: (store, body) => planDelete(store, store.require(recordCollection(body), String(body.id))),
    'unlink-blocks': (store, body) => planUnlinkBlocks(store, store.require(PAGES, String(body.page))),
    'replace-block': (store, body) => planReplaceBlock(store, store.require(BLOCKS, String(body.block)), store.get(BLOCKS, String(body.with ?? ''))),
};
// The server is for this machine only: there is no setting to listen elsewhere.
const LISTEN_HOST = '127.0.0.1';
const MIME = {
    '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
    '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.pdf': 'application/pdf',
};
// Lays a rendered page out as printed sheets, as the preview's Pages mode does (see paged-preview.js).
const pagedHead = nonce => `<script nonce="${nonce}" src="/paged-preview.js"></script><script nonce="${nonce}" src="/vendor/paged.polyfill.js"></script>`;
// A rendered page is sandboxed, with an origin of its own (see renderPolicy), and browsers load a font from
// another origin only when the server allows it: any site may then read a font by its path, as it may see an image.
const FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf', '.otf']);
// An SVG opened as a page could run scripts in the app's origin; this policy blocks them.
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
// A rendered page holds HTML from its records, which may come from elsewhere (a portable page, say): Markdown
// lets it through. Sandboxed, the page has an origin of its own, so nothing in it can reach the app's API; only
// the app's own scripts run (Paged.js), by nonce, so a record's cannot read the page. Images and links in
// records still load and open (outside the sandbox), so they can make requests, but without a script they
// cannot read the page.
const renderPolicy = nonce => "sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox; "
    + `script-src ${nonce ? `'nonce-${nonce}'` : "'none'"}; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'`;

export async function createApp(config) {
    const store = await new Store(config.general.dataDir, { trash: config.general.trash }).load();
    const app = { config, store, registry: await loadRegistry(config.general.dataDir), clients: new Set() };

    const broadcast = event => {
        const line = `data: ${JSON.stringify(event)}\n\n`;
        for (const res of app.clients) {
            res.write(line);
        }
    };
    // A block's event names the block it uses, so a preview of a family can tell when a block joins it.
    store.on('change', event => broadcast(event.collection === BLOCKS && event.id
        ? { ...event, base: parseLink(store.get(BLOCKS, event.id)?.data?.use) ?? null }
        : event));
    store.on('definitions', async () => {
        try {
            app.registry = await loadRegistry(config.general.dataDir);
        } catch (e) {
            console.error(`reloading definitions failed: ${e.message}`);
        }
        broadcast({ definitions: true });
    });
    store.on('error', e => console.error(e));
    return app;
}

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
    const payload = type.startsWith('application/json') ? JSON.stringify(body) : body;
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
    res.end(payload);
}

async function readJson(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
        throw new AppError('send JSON with content-type: application/json', 415);
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
            throw new AppError('request too large', 413);
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
        throw new AppError('invalid JSON');
    }
}

/** A short label for a list: a title, a name, or the start of the first content item. */
function labelOf(data, rolesOf) {
    const name = data.title || roleValue(data, rolesOf, 'title');
    if (name) {
        return String(name);
    }
    let first = Array.isArray(data.content) ? data.content[0] : undefined;
    if (first && typeof first === 'object') {
        first = Object.keys(first)[0];
    }
    if (first === undefined || first === null || first === '') {
        return null;
    }
    const text = String(first).replace(/[*_~`]/g, '').split(/:\s/)[0].trim();
    return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

function listEntry(record, resolver, rolesOf) {
    let data = record.data ?? {};
    if (record.collection === BLOCKS && !record.error) {
        try {
            data = { ...resolver.block(record.id), title: data.title };
        } catch {
            // Shown as an error when the block is opened.
        }
    }
    const uses = record.collection === PAGES
        ? Resolver.usedIds(record.data)
        : [parseLink(record.data?.use)].filter(Boolean);
    return {
        id: record.id,
        rev: record.rev,
        title: labelOf(data, rolesOf),
        type: data.type ?? null,
        use: record.data?.use ?? null,
        lang: data.lang ?? null,
        fields: data.fields ?? null,
        uses,
        archived: archivedAt(record.data),
        error: record.error,
    };
}

/** An unsaved draft sent with a preview: {collection, id, yaml}. */
function overlayFrom(body) {
    if (!body?.draft) {
        return null;
    }
    const { collection, id, yaml } = body.draft;
    try {
        return { collection, id, data: parseYaml(String(yaml ?? '')) };
    } catch (e) {
        throw new AppError(`invalid YAML: ${e.message}`);
    }
}

/** A saved block's preview, alone or with its variants (`?variants`), as the app shows it. */
function renderSavedBlock(ctx, blockId, params) {
    const render = params.has('variants') ? renderVariantsPreview : renderBlockPreview;
    return render(ctx, blockId, { theme: params.get('theme') ?? undefined, lang: params.get('lang') ?? undefined });
}

function withPagedHead(html, nonce) {
    const at = html.search(/<\/head>/i);
    return at < 0 ? pagedHead(nonce) + html : html.slice(0, at) + pagedHead(nonce) + html.slice(at);
}

export async function handle(app, req, res) {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const { store } = app;
    const ctx = { store, registry: app.registry, config: app.config };
    const method = req.method;

    if (method === 'GET' && (url.pathname === '/' || url.pathname === '/app.html')) {
        return send(res, 200, appHtmlWithSettings(await fsp.readFile(APP_HTML, 'utf8'), app.config), 'text/html; charset=utf-8');
    }

    if (method === 'GET' && Object.hasOwn(APP_FILES, url.pathname)) {
        return send(res, 200, await fsp.readFile(APP_FILES[url.pathname], 'utf8'), `${MIME[path.extname(url.pathname)]}; charset=utf-8`);
    }

    if (method === 'GET' && parts[0] === 'blob') {
        const rel = parts.slice(1);
        if (!rel.length || !rel.every(isSafeName)) {
            throw new NotFoundError('not found');
        }
        const file = path.join(store.root, 'blob', ...rel);
        const data = await fsp.readFile(file).catch(() => null);
        if (!data) {
            throw new NotFoundError('not found');
        }
        const ext = path.extname(file).toLowerCase();
        const headers = ext === '.svg' ? { 'content-security-policy': SVG_CSP }
            : FONT_EXTENSIONS.has(ext) ? { 'access-control-allow-origin': '*' } : {};
        return send(res, 200, data, MIME[ext] ?? 'application/octet-stream', headers);
    }

    // A page, or a block's preview, as a standalone HTML document for printing to PDF; `?pages` lays it out with Paged.js.
    if (method === 'GET' && parts[0] === 'render' && (parts.length === 2 || (parts.length === 3 && parts[1] === 'block'))) {
        const { html } = parts.length === 2 ? renderPage(ctx, parts[1]) : renderSavedBlock(ctx, parts[2], url.searchParams);
        const nonce = url.searchParams.has('pages') ? randomBytes(16).toString('base64') : null;
        return send(res, 200, nonce ? withPagedHead(html, nonce) : html, 'text/html; charset=utf-8',
            { 'content-security-policy': renderPolicy(nonce) });
    }

    // Pages printed together, a frame for each of their sheets; sandboxed as /render is, as its frames show records.
    if (method === 'GET' && parts[0] === 'print-set' && parts.length === 1) {
        const ids = url.searchParams.getAll('p');
        if (!ids.length) {
            throw new AppError('name the pages to print: /print-set?p=<page>&p=<page>');
        }
        const members = ids.map(id => ({ id, title: store.require(PAGES, id).data?.title ?? id }));
        const nonce = randomBytes(16).toString('base64');
        return send(res, 200, printSetHtml(members, nonce), 'text/html; charset=utf-8',
            { 'content-security-policy': renderPolicy(nonce) });
    }

    if (parts[0] !== 'api') {
        throw new NotFoundError('not found');
    }
    const [, area, collection, id, action] = parts;

    if (method === 'GET' && area === 'events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        app.clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);
        req.on('close', () => {
            clearInterval(ping);
            app.clients.delete(res);
        });
        return;
    }

    if (method === 'GET' && area === 'definitions') {
        const { registry } = app;
        return send(res, 200, {
            format: store.dbInfo.format,
            defaultPageType: DEFAULT_PAGE_TYPE,
            pageTypes: [...registry.pageTypes.values()].map(t => ({
                id: t.id, name: t.name, description: t.description, builtIn: t.builtIn, skeleton: t.skeleton, options: t.options, localOptions: t.localOptions, contract: t.contract,
            })),
            collections: [...store.collections.keys()].sort(),
            defaultTheme: app.config.general.defaultTheme,
            defaultLang: app.config.general.defaultLang,
            errors: registry.errors,
            types: [...registry.types.values()].map(t => ({
                id: t.id, name: t.name, description: t.description, builtIn: t.builtIn, skeleton: t.skeleton, schema: t.schema, fields: t.fields, roles: t.roles,
            })),
            themes: [...registry.themes.values()].map(t => ({
                id: t.id, name: t.name, description: t.description, builtIn: t.builtIn, pageType: t.pageType, contract: t.contract, options: t.options, localOptions: t.localOptions,
            })),
        });
    }

    // A page laid out by a theme at its own sizes, for the Themes tool's check.
    if (method === 'GET' && area === 'themes' && collection && id === 'sample' && !action) {
        return send(res, 200, renderThemeSample(ctx, collection));
    }

    if (method === 'GET' && area === 'doctor') {
        return send(res, 200, { issues: checkDatabase(ctx) });
    }

    if (area === 'preview' && method === 'POST') {
        const body = await readJson(req);
        const overlay = overlayFrom(body);
        const withArchiveNotes = (collection, id, result) => ({
            ...result, warnings: [...archivedLinkNotes(store, collection, id, overlay), ...result.warnings ?? []],
        });
        if (body.page) {
            const adjust = Object.hasOwn(body, 'adjust') ? body.adjust : undefined;
            return send(res, 200, withArchiveNotes(PAGES, body.page, renderPage(ctx, body.page, { overlay, markEntries: true, adjust })));
        }
        if (body.block) {
            const renderBlock = body.variants ? renderVariantsPreview : renderBlockPreview;
            const focus = typeof body.focus === 'string' ? body.focus : undefined;
            return send(res, 200, withArchiveNotes(BLOCKS, body.block, renderBlock(ctx, body.block, { overlay, theme: body.theme, lang: body.lang, focus })));
        }
        throw new AppError('send "page" or "block"');
    }

    if (area === 'plans' && method === 'POST' && collection && !id) {
        const planner = Object.hasOwn(PLANNERS, collection) ? PLANNERS[collection] : null;
        if (!planner) {
            throw new NotFoundError(`no operation "${collection}"`);
        }
        return send(res, 200, markArchived(store, planner(store, await readJson(req), app.registry)));
    }

    if (area === 'changes' && method === 'POST' && !collection) {
        const body = await readJson(req);
        return send(res, 200, { applied: await applyChanges(store, body.changes) });
    }

    if (area === 'retire' && !collection && method === 'GET') {
        return send(res, 200, { candidates: retireCandidates(store) });
    }

    if (area === 'trash' && !collection) {
        if (method === 'GET') {
            return send(res, 200, { enabled: store.trash, items: await listTrash(store) });
        }
        if (method === 'POST') {
            const body = await readJson(req);
            if (body.restore) {
                return send(res, 200, publicRecord(await restoreFromTrash(store, body.restore)));
            }
            if (body.purge === 'all' || Array.isArray(body.purge)) {
                await purgeTrash(store, body.purge === 'all' ? null : body.purge);
                return send(res, 200, { ok: true });
            }
            throw new AppError('send "restore": a key, or "purge": a list of keys or "all"');
        }
    }

    if (area !== 'data' || !collection) {
        throw new NotFoundError('not found');
    }

    if (!id) {
        if (method === 'GET') {
            const resolver = new Resolver(store);
            return send(res, 200, store.list(collection).map(r => listEntry(r, resolver, app.registry.rolesOf)));
        }
        if (method === 'POST') {
            const body = await readJson(req);
            let data = body.data;
            if (data === undefined && typeof body.yaml === 'string') {
                try {
                    data = parseYaml(body.yaml);
                } catch {
                    // The store reports invalid YAML.
                }
            }
            const record = await store.create(collection, body, {
                idHint: body.idHint ?? data?.title,
                fallback: typeOfNew(store, collection, data),
            });
            return send(res, 201, publicRecord(record));
        }
    }

    if (id && !action) {
        if (method === 'GET') {
            const record = store.require(collection, id);
            const resolver = new Resolver(store);
            const extra = {};
            if (collection === BLOCKS) {
                extra.usedBy = resolver.usedBy(id);
                try {
                    const resolved = resolver.block(id);
                    extra.resolved = resolved;
                    extra.problems = app.registry.validate(resolved);
                } catch (e) {
                    extra.problems = [e.message];
                }
            }
            return send(res, 200, { ...publicRecord(record), ...extra });
        }
        if (method === 'PUT') {
            const body = await readJson(req);
            return send(res, 200, publicRecord(await store.update(collection, id, body, { rev: body.rev })));
        }
        if (method === 'DELETE') {
            await store.remove(collection, id, { rev: url.searchParams.get('rev') });
            return send(res, 200, { ok: true });
        }
    }

    if (id && action === 'duplicate' && method === 'POST') {
        const body = await readJson(req);
        const record = store.require(collection, id);
        if (record.error) {
            throw new AppError(`"${id}" cannot be read, so it cannot be duplicated: ${record.error}`);
        }
        const copy = await duplicateRecord(store, record, { title: body.title });
        return send(res, 201, publicRecord(copy));
    }

    throw new NotFoundError('not found');
}

/** Only requests addressed to this machine by name are served, which blocks DNS-rebinding pages. */
function hostAllowed(req, port) {
    const host = (req.headers.host ?? '').toLowerCase();
    return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host);
}

export async function startServer(config) {
    const app = await createApp(config);
    app.store.watch();
    let port = config.general.port;
    const server = http.createServer((req, res) => {
        if (!hostAllowed(req, port)) {
            return send(res, 403, { error: 'forbidden host' });
        }
        handle(app, req, res).catch(e => {
            const status = e.status ?? 500;
            if (status >= 500) {
                console.error(e);
            }
            if (!res.headersSent) {
                send(res, status, { error: e.message, details: e.details });
            } else {
                res.end();
            }
        });
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.general.port, LISTEN_HOST, resolve);
    });
    port = server.address().port;
    server.on('close', () => app.store.close());
    return { app, server, port };
}
