// Renders a page (one CV) to a complete HTML document.
import MarkdownIt from 'markdown-it';
import { BASE_CSS } from './registry.js';
import { groupContent } from './filters.js';
import { parseSort, sortEntries } from './sort.js';
import { roleValue } from './roles.js';
import { BLOCKS, PAGES, Resolver, toLink } from './resolve.js';
import { AppError } from './errors.js';
import { DEFAULT_PAGE_TYPE } from './pages.js';
import { APP_KEY, layered, pageOptions, themeOf } from './options.js';
import { DEFAULTS } from './config.js';
import { archivedAt } from './record.js';
import { adjustCss, adjustedSizes } from './adjust.js';

const md = new MarkdownIt({ html: true, linkify: true });

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** "rtl" for a language written right to left (ar, fa, he, ur, …), else "ltr". */
export function textDirection(lang) {
    try {
        const locale = new Intl.Locale(lang);
        return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === 'rtl' ? 'rtl' : 'ltr';
    } catch {
        return 'ltr';
    }
}

/** Sorts a section's entries by its `sort` in effect (see ./sort.js). A bad rule keeps the written order, with a warning. */
function sortSection(entries, sort, lang, rolesOf, warnings, title) {
    let keys;
    try {
        keys = parseSort(sort);
    } catch (e) {
        warnings.push(`section "${title ?? ''}": sort ${JSON.stringify(sort)}: ${e.message}; keeping the written order`);
        return entries;
    }
    return sortEntries(entries, keys, lang, rolesOf);
}

function errorHtml(message, attributes = '') {
    return `<div class="cv-error"${attributes}>${escapeHtml(message)}</div>`;
}

/**
 * Renders one resolved block with the theme's template for its type, or else
 * the type's own, its values read as the type's schema types them.
 * `attributes` go on its element, or on the error box in its place.
 */
export function renderBlock(registry, resolved, context, warnings, theme = null, attributes = '') {
    const type = registry.types.get(resolved.type);
    const block = type ? registry.typed(resolved) : resolved;
    const label = block.id ? `"${block.id}"` : `an inline ${block.type} block`;
    if (!type) {
        warnings.push(`${label}: unknown type "${block.type}"`);
        return errorHtml(`${label}: unknown type "${block.type}"`, attributes);
    }
    for (const problem of registry.validate(block)) {
        warnings.push(`${label} (${block.type}): ${problem}`);
    }
    const view = { ...block, groups: groupContent(block.content) };
    try {
        const template = theme?.templates?.get(block.type) ?? type.template;
        const inner = template.render({
            ...context,
            block: view,
            labels: registry.labels(block.type, context.lang, context.defaultLang),
            warn: message => warnings.push(`${label} (${block.type}): ${message}`),
        });
        const idAttr = block.id ? ` data-id="${escapeHtml(block.id)}"` : '';
        return `<div class="cv-block cv-block--${escapeHtml(block.type)}"${idAttr}${attributes}>${inner}</div>`;
    } catch (e) {
        warnings.push(`${label}: template error: ${e.message}`);
        return errorHtml(`${label}: template error: ${e.message}`, attributes);
    }
}


/**
 * Renders a page. `overlay` ({collection, id, data}) previews an unsaved
 * draft of the page or of a block it uses. Problems never stop the render:
 * they are listed in `warnings`, and broken blocks show as error boxes.
 * With `markEntries`, as in the app's preview, each entry's element carries
 * where it is written in the page: data-entry="section:entry", counted from 0
 * in the written order, whatever order the section is sorted in.
 */
/**
 * Given `adjust`, the page is rendered with those sizes in place of its own
 * options.icv.adjust, or with its theme's when it is null, to try sizes out.
 */
export function renderPage({ store, registry, config = {} }, pageId, { overlay = null, markEntries = false, adjust } = {}) {
    const resolver = new Resolver(store, overlay);
    const record = resolver.record(PAGES, pageId);
    if (!record) {
        throw new AppError(`no page "${pageId}"`, 404);
    }
    if (record.error) {
        throw new AppError(`page "${pageId}" cannot be read: ${record.error}`);
    }
    const data = adjust === undefined ? record.data : withAdjust(record.data, adjust);
    return renderPageData({ store, registry, config, resolver }, pageId, data, { markEntries });
}

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `data` with `adjust` as its options.icv.adjust, or with none when it is null. */
function withAdjust(data, adjust) {
    const options = isMapping(data.options) ? data.options : {};
    const app = { ...(isMapping(options[APP_KEY]) ? options[APP_KEY] : {}) };
    delete app.adjust;
    return { ...data, options: { ...options, [APP_KEY]: adjust === null ? app : { ...app, adjust } } };
}

/**
 * Renders a page laid out by `themeId` at its theme's sizes, to check the
 * theme with: the first page, by id, that uses it, else the first of its page
 * type, else none (page null). Archived pages are left out.
 */
export function renderThemeSample({ store, registry, config = {} }, themeId) {
    const theme = registry.themes.get(themeId);
    if (!theme) {
        throw new AppError(`no theme "${themeId}"`, 404);
    }
    const pageType = registry.pageTypeOf(theme.pageType);
    const defaultTheme = config.general?.defaultTheme ?? DEFAULTS.general.defaultTheme;
    const candidates = store.list(PAGES)
        .filter(record => !record.error && (record.data.type ?? DEFAULT_PAGE_TYPE) === theme.pageType && !archivedAt(record.data))
        .sort((a, b) => a.id.localeCompare(b.id));
    const sample = candidates.find(record => (themeOf(record.data, pageType.options) ?? defaultTheme) === themeId) ?? candidates[0];
    if (!sample) {
        return { page: null, html: null, warnings: [] };
    }
    const atThemeSizes = withAdjust(sample.data, null);
    const data = { ...atThemeSizes, options: { ...atThemeSizes.options, [APP_KEY]: { ...atThemeSizes.options[APP_KEY], theme: themeId } } };
    const rendered = renderPageData({ registry, config, resolver: new Resolver(store) }, sample.id, data);
    return { page: { id: sample.id, title: sample.data.title ?? sample.id }, ...rendered };
}

export function renderPageData({ registry, config = {}, resolver }, pageId, data, { markEntries = false } = {}) {
    const pageType = registry.pageTypeOf(data.type);
    if (!pageType) {
        throw new AppError(`page "${pageId}" is of type "${data.type}", which cannot be rendered; known types: ${[...registry.pageTypes.keys()].join(', ')}`);
    }
    if (data.sections !== undefined && !Array.isArray(data.sections)) {
        throw new AppError('"sections" must be a list');
    }
    const warnings = [
        ...registry.errors.map(e => `definitions: ${e}`),
        ...pageType.check(data).map(e => `page ${e}`),
    ];
    const defaultLang = config.general?.defaultLang ?? 'en';
    const lang = typeof data.lang === 'string' && data.lang ? data.lang : defaultLang;
    const page = { ...data, id: pageId };
    const themeId = themeOf(data, pageType.options) ?? config.general?.defaultTheme ?? DEFAULTS.general.defaultTheme;
    let theme = registry.themes.get(themeId);
    if (!theme) {
        warnings.push(`unknown theme "${themeId}"`);
        theme = { id: themeId, name: themeId, css: '', layout: registry.fallbackLayout, templates: new Map(), options: {}, localOptions: [] };
    }
    const options = pageOptions(data, {
        defaults: layered(pageType.options, theme.options),
        local: { app: pageType.localOptions, own: theme.localOptions },
    });
    const context = { page, lang, dir: textDirection(lang), defaultLang, theme: { id: theme.id, name: theme.name } };
    const { adjust } = options.page[APP_KEY];
    const unadjustable = Object.keys(adjustedSizes(adjust)).filter(key => key !== 'margin');
    if (unadjustable.length && !theme.contract) {
        warnings.push(`theme "${theme.id}" states no contract, so options.${APP_KEY}.adjust may not change ${unadjustable.join(', ')}`);
    }
    const style = [theme.css, adjustCss(adjust)].filter(Boolean).join('\n');

    const sections = (data.sections ?? []).map((section, index) => {
        const title = section?.title ?? '';
        const inSection = options.section(section);
        const app = inSection[APP_KEY];
        let entries = [];
        if (!section || typeof section !== 'object' || (section.blocks !== undefined && !Array.isArray(section.blocks))) {
            warnings.push(`section ${index + 1}: must be a mapping whose "blocks" is a list`);
        } else {
            entries = (section.blocks ?? []).map((entry, at) => {
                const place = `${index}:${at}`;
                try {
                    return { ...resolver.entry(entry, data, warnings), place };
                } catch (e) {
                    warnings.push(`section "${title}": ${e.message}`);
                    return { kind: 'error', message: e.message, place };
                }
            });
        }
        entries = sortSection(entries, app.sort, lang, registry.rolesOf, warnings, title);
        const sectionContext = { ...context, section: { title, options: inSection, index }, options: inSection };
        const blocks = entries.map(entry => {
            const marker = markEntries ? ` data-entry="${entry.place}"` : '';
            if (entry.kind === 'raw') {
                return { html: `<div class="cv-block cv-block--raw"${marker}>${md.render(entry.markdown)}</div>` };
            }
            if (entry.kind === 'error') {
                return { html: errorHtml(entry.message, marker) };
            }
            return { html: renderBlock(registry, entry.block, sectionContext, warnings, theme, marker) };
        });
        const classes = ['cv-section', `cv-section--${index + 1}`];
        if (app.compact) {
            classes.push('cv-section--compact');
        }
        if (app.class) {
            classes.push(String(app.class));
        }
        return { title, options: inSection, classes: classes.join(' '), blocks };
    });

    let html;
    try {
        html = theme.layout.render({ ...context, options: options.page, sections, baseCss: BASE_CSS, style });
    } catch (e) {
        warnings.push(`theme "${theme.id}" layout: ${e.message}`);
        html = `<!doctype html><meta charset="utf-8">${errorHtml(`theme "${theme.id}" layout: ${e.message}`)}`;
    }
    return { html, warnings: [...new Set(warnings)], deps: [...resolver.reads].sort() };
}

/**
 * Previews one block as a page with a single section, using a theme.
 * Used by the app to show a block, or an unsaved draft of one.
 */
export function renderBlockPreview({ store, registry, config = {} }, blockId, { overlay = null, theme, lang } = {}) {
    const resolver = resolverWithBlock(store, overlay, blockId);
    const sections = [{ blocks: [{ use: toLink(blockId) }], options: { [APP_KEY]: { sort: false } } }];
    return renderPageData({ registry, config, resolver }, `${blockId} (preview)`, previewPageData(resolver, config, blockId, sections, { theme, lang }));
}

// Marks the open block among its variants, and the archived ones; any theme gets it, since the page is never saved.
function variantsCss(otherVariantsOpacity) {
    return `<style>
.cv-variant { opacity: ${otherVariantsOpacity}; }
.cv-variant--open { opacity: 1; box-shadow: -6px 0 0 #2f5d8a; }
.cv-variant--archived .cv-section__title::after {
  content: "archived"; margin-left: 0.6em; padding: 0 0.5em; border-radius: 0.7em; vertical-align: 0.15em;
  font: 500 0.62em/1.5 system-ui, sans-serif; font-style: normal; letter-spacing: 0.02em;
  color: #6b6b66; background: #efefec;
}
@media print { .cv-variant { opacity: 1; box-shadow: none; } .cv-variant--archived .cv-section__title::after { content: none; } }
</style>`;
}

/**
 * Previews a block's whole family (see Resolver#family) as a page that is
 * never saved: one section per variant, titled with its name, the open block
 * marked: `focus` when it is a member, such as a block being edited while
 * another is previewed, or else `blockId`. `variants` lists the members shown
 * and the pages that use each (see shownMembers).
 * A draft whose file is gone belongs to no family, so it is shown alone, with a warning.
 */
export function renderVariantsPreview({ store, registry, config = {} }, blockId, { overlay = null, theme, lang, focus } = {}) {
    if (overlay && !store.get(BLOCKS, blockId)) {
        const alone = renderBlockPreview({ store, registry, config }, blockId, { overlay, theme, lang });
        const gone = "This block's file no longer exists, so its variants can't be shown; Duplicate saves your text under a new id";
        return { ...alone, warnings: [gone, ...alone.warnings] };
    }
    const resolver = resolverWithBlock(store, overlay, blockId);
    const pages = resolver.list(PAGES).map(p => ({ id: p.id, title: p.data?.title ?? p.id, uses: Resolver.usedIds(p.data) }));
    const isArchived = id => !!archivedAt(resolver.record(BLOCKS, id)?.data);
    const variants = shownMembers(resolver.family(blockId), isArchived, [blockId, focus]).map(({ id, depth }) => ({
        id,
        depth,
        title: blockName(resolver, registry, id),
        archived: isArchived(id),
        pages: pages.filter(p => p.uses.includes(id)).map(({ id: pageId, title }) => ({ id: pageId, title })),
    }));
    const marked = variants.some(v => v.id === focus) ? focus : blockId;
    const sections = variants.map(v => ({
        title: `${'↳ '.repeat(v.depth)}${v.title}`,
        options: { [APP_KEY]: { sort: false, class: ['cv-variant', v.id === marked && 'cv-variant--open', v.archived && 'cv-variant--archived'].filter(Boolean).join(' ') } },
        blocks: [{ use: toLink(v.id) }],
    }));
    const rendered = renderPageData({ registry, config, resolver }, `${blockId} (variants)`, previewPageData(resolver, config, blockId, sections, { theme, lang }));
    const otherVariantsOpacity = config.preview?.otherVariantsOpacity ?? DEFAULTS.preview.otherVariantsOpacity;
    return { ...rendered, html: withStyle(rendered.html, variantsCss(otherVariantsOpacity)), variants };
}

/**
 * The family members a variants preview shows: the active ones, the `kept`
 * ones (the open block), and any archived one that a shown member inherits
 * from, so every variant still sits under its base. `family` is depth first.
 */
function shownMembers(family, isArchived, kept) {
    const shown = new Set();
    for (let i = family.length - 1; i >= 0; i--) {
        const { id, depth } = family[i];
        const subtreeEnd = family.findIndex((m, j) => j > i && m.depth <= depth);
        const descendants = family.slice(i + 1, subtreeEnd < 0 ? family.length : subtreeEnd);
        if (!isArchived(id) || kept.includes(id) || descendants.some(d => shown.has(d.id))) {
            shown.add(id);
        }
    }
    return family.filter(m => shown.has(m.id));
}

function resolverWithBlock(store, overlay, blockId) {
    const resolver = new Resolver(store, overlay);
    if (!resolver.record(BLOCKS, blockId)) {
        throw new AppError(`no block "${blockId}"`, 404);
    }
    return resolver;
}

function previewPageData(resolver, config, blockId, sections, { theme, lang }) {
    return {
        type: DEFAULT_PAGE_TYPE,
        title: blockId,
        lang: lang ?? resolver.record(BLOCKS, blockId).data?.lang ?? config.general?.defaultLang ?? 'en',
        options: { [APP_KEY]: { theme: theme ?? config.general?.defaultTheme ?? DEFAULTS.general.defaultTheme } },
        sections,
    };
}

function blockName(resolver, registry, id) {
    const data = resolver.record(BLOCKS, id)?.data;
    if (data?.title) {
        return String(data.title);
    }
    try {
        return String(roleValue(resolver.block(id), registry.rolesOf, 'title') ?? id);
    } catch {
        return id;
    }
}

function withStyle(html, style) {
    const at = html.search(/<\/head>/i);
    return at < 0 ? style + html : html.slice(0, at) + style + html.slice(at);
}
