// Plans the migration of a v1 vault: which notes become which v2 blocks and
// pages, without writing anything. See ./index.js for the writing part.
//
// v1 conventions this relies on:
//   - a block note's name starts with its type code and a number:
//     "EMPEN1 Speedwagon 1" is type EMPEN (employment, English);
//   - a note whose name extends another's by " ..." is a variant of it:
//     "EMPEN1 Speedwagon 1" and "... 2" are variants of "EMPEN1 Speedwagon";
//   - a Markdown CV is headings followed by [[links]]; a "0x..." heading takes
//     its title and options from the fields "0x...:: Title" and "0x....options:: {json}";
//   - a YAML CV is a note whose body starts with `type: cv`, or whose frontmatter has
//     `type: cv` and holds the CV; before that mark existed, its body started with `sections:`;
//   - a layout note has `RenderFile` and picks a template such as en1 or zh1.
//
// Part of the v1 migrator; remove with it once v1 is no longer supported.
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { readNote, splitNote, linkTarget } from './markdown.js';
import { isSafeName, slugify } from '../ids.js';
import { toLink } from '../links.js';
import { EXT } from '../record.js';

/** v1 type codes of the shipped templates: category + language. */
export const TYPE_CATEGORIES = { PRF: 'profile', STM: 'statement', EMP: 'employment', EDU: 'education', AWD: 'award', SKL: 'skill' };
export const TYPE_LANGS = { EN: 'en', ZH: 'zh' };
/** v1 templates and the language they render. */
export const TEMPLATE_LANGS = { en1: 'en', zh1: 'zh' };
/** Frontmatter Obsidian itself uses; kept at the top level of a block, not in `fields`. */
const OBSIDIAN_KEYS = ['tags', 'aliases', 'cssclasses', 'cssclass', 'publish'];

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const stable = v => JSON.stringify(v, (_k, x) => (isMapping(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
const same = (a, b) => stable(a) === stable(b);

/** "EMPEN1 Speedwagon 1" -> "EMPEN"; null when the name has no type code. */
export function typeCodeOf(name) {
    const m = /^([A-Za-z]+)\d+$/.exec(name.split(' ')[0]);
    return m ? m[1] : null;
}

/**
 * Maps a v1 type code to a v2 type and language. `custom` (from --types)
 * maps codes of your own templates: {PRJEN: {type: project, lang: en}}.
 * Unknown codes are kept as the type, so nothing is lost; the report lists them.
 */
export function mapType(code, custom = {}) {
    const own = custom[code];
    if (own) {
        return typeof own === 'string' ? { type: own } : { type: own.type ?? code, lang: own.lang };
    }
    for (const [prefix, type] of Object.entries(TYPE_CATEGORIES)) {
        const lang = TYPE_LANGS[code.slice(prefix.length)];
        if (code.startsWith(prefix) && lang) {
            return { type, lang };
        }
    }
    return { type: code, unknown: true };
}

async function listNotes(dir) {
    const out = [];
    async function walk(d) {
        let entries;
        try {
            entries = await fsp.readdir(d, { withFileTypes: true });
        } catch (e) {
            if (e.code === 'ENOENT') {
                return;
            }
            throw e;
        }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            if (e.name.startsWith('.')) {
                continue;
            }
            const full = path.join(d, e.name);
            if (e.isDirectory()) {
                await walk(full);
            } else if (e.isFile()) {
                out.push(full);
            }
        }
    }
    await walk(dir);
    return out;
}

/** Whether a line is v1's mark of a YAML CV, in any YAML quoting: `type: cv`, `"type": 'cv'`, `type: cv # note`. */
function isCvMark(line) {
    if (/^\s/.test(line)) {
        return false;
    }
    try {
        const data = yaml.load(line, { schema: yaml.CORE_SCHEMA });
        return isMapping(data) && Object.keys(data).length === 1 && data.type === 'cv';
    } catch {
        return false;
    }
}

/** Where a note holds a YAML CV: 'body', 'frontmatter' (v1 reads the body first), or null when it is not one. */
function yamlCvIn(frontmatter, body) {
    const firstLine = body.split(/\r?\n/).find(l => l.trim()) ?? '';
    if (isCvMark(firstLine)) {
        return 'body';
    }
    if (frontmatter.type === 'cv' && frontmatter.sections !== undefined) {
        return 'frontmatter';
    }
    return /^sections\s*:/.test(firstLine) ? 'body' : null;
}

/** v1 content items ({heading, text}) as v2 content: plain items, or {Heading: [items]} runs. */
export function toContent(items) {
    const out = [];
    let group = null;
    for (const { heading, text } of items) {
        if (heading === null) {
            group = null;
            out.push(text);
        } else if (group?.heading === heading) {
            group.items.push(text);
        } else {
            group = { heading, items: [text] };
            out.push({ [heading]: group.items });
        }
    }
    return out;
}

/** v1 section options -> v2: `appendNewline: false` is `compact`; spacing is the theme's job now. */
function toSectionOptions(options, warn) {
    if (!isMapping(options)) {
        return undefined;
    }
    const out = { ...options };
    if ('appendNewline' in out) {
        if (out.appendNewline === false) {
            out.compact = true;
        }
        delete out.appendNewline;
    }
    if ('newlineHeight' in out) {
        warn(`section option newlineHeight (${out.newlineHeight}) is not migrated; spacing is set by the theme's CSS`);
        delete out.newlineHeight;
    }
    return Object.keys(out).length ? out : undefined;
}

/** "EMPEN1 Speedwagon 1" -> "Speedwagon 1"; a name that is only a code stays as it is. */
export function stripCode(name) {
    const m = /^[A-Za-z]+\d+\s+(\S[\s\S]*)$/.exec(name);
    return m ? m[1].trim() : name;
}

/** Whether a note name can be used as an id as it is: a safe file name, and nothing that breaks a [[link]]. */
export function isKeepableName(name) {
    return isSafeName(name) && !/[[\]|#^]/.test(name) && Buffer.byteLength(name + EXT) <= 255;
}

/** Text that could not be read, kept in `remarks` so nothing is lost. */
const unreadableRemark = (what, error, text) => `v1 ${what} that is not valid YAML (${error}):\n${text}`;
const joinRemarks = (...parts) => parts.filter(Boolean).join('\n\n') || undefined;

/**
 * Options:
 *   blocksDir, pagesDir  where the v1 notes are, in the vault
 *   types                v2 types for v1 type codes of your own (see mapType)
 *   all                  migrate notes that would otherwise be left out (no type code, unreadable
 *                        frontmatter or YAML, no sections, a name another note has), with warnings,
 *                        so they can be fixed or deleted in the new database
 *   stripCodes           drop the type code from note names used as titles ("EMPEN1 Foo" -> "Foo")
 *   keepNames            ids are the note names as they are ("EMPEN1 Foo" -> "EMPEN1 Foo.icv.md")
 */
export async function planMigration(vault, {
    blocksDir = '600 Elements', pagesDir = '700 Applications', types = {},
    all = false, stripCodes = false, keepNames = false,
} = {}) {
    vault = path.resolve(vault);
    const report = {
        blocks: [], variants: [], pages: [], skipped: [], warnings: [], unknownTypes: new Set(), assets: [],
        options: { all, stripCodes, keepNames },
    };
    const rel = file => path.relative(vault, file);
    const warn = (file, message) => report.warnings.push({ file: rel(file), message });
    // `byAll`: --all would migrate it.
    const skip = (file, reason, byAll = false) => report.skipped.push({ file: rel(file), reason, ...(byAll ? { all: true } : {}) });
    const titleOf = name => (stripCodes ? stripCode(name) : name);

    const allFiles = await listNotes(vault);
    const fileSet = new Set(allFiles);
    const filesByName = new Map(); // basename (with extension) -> paths, for attachments linked by name only
    for (const f of allFiles) {
        const name = path.basename(f);
        filesByName.set(name, [...(filesByName.get(name) ?? []), f]);
    }
    /** The vault file an attachment link points to: by path (from the vault, then from the note), else by name. */
    const findAttachment = (link, file) => {
        if (link.includes('/')) {
            for (const base of [vault, path.dirname(file)]) {
                const full = path.resolve(base, link);
                const r = path.relative(vault, full);
                if (!r.startsWith('..') && !path.isAbsolute(r) && fileSet.has(full)) {
                    return full;
                }
            }
        }
        const found = filesByName.get(path.basename(link)) ?? [];
        if (found.length > 1) {
            warn(file, `${found.length} files in the vault are named ${path.basename(link)}; [[${link}]] is taken to be ${rel(found[0])}`);
        }
        return found[0];
    };

    const ids = new Set();
    // Kept names are unique per collection, ignoring case, as macOS and Windows file names do.
    const keptNames = { blocks: new Set(), pages: new Set() };
    const newId = (collection, name, file) => {
        if (keepNames) {
            let id = name;
            if (!isKeepableName(name)) {
                id = slugify(name) || (collection === 'pages' ? 'cv' : 'block');
                warn(file, `the note name cannot be an id as it is (too long, or it has characters that break links), so the id is "${id}"`);
            }
            let unique = id;
            for (let n = 2; keptNames[collection].has(unique.toLowerCase()); n++) {
                unique = `${id} ${n}`;
            }
            if (unique !== id) {
                warn(file, `the id "${id}" is taken by another note, so this one is "${unique}"`);
            }
            keptNames[collection].add(unique.toLowerCase());
            return unique;
        }
        const base = slugify(name) || 'block';
        let id = base;
        for (let n = 2; ids.has(id); n++) {
            id = `${base}-${n}`;
        }
        ids.add(id);
        return id;
    };
    const readOrSkip = (file, text) => {
        try {
            const note = readNote(text, { lenient: all });
            if (note.unreadable) {
                warn(file, `its frontmatter is not valid YAML (${note.unreadable.error}); it is kept in remarks, and the fields in it are not migrated`);
            }
            return note;
        } catch (e) {
            skip(file, `its frontmatter is not valid YAML: ${e.reason ?? e.message}`, true);
            return null;
        }
    };

    // ---------- blocks
    const elements = new Map(); // note name -> {name, file, code, mapped, note, id}; what CVs link to
    const loose = []; // migrated with --all only: notes whose name another note has, so no link reaches them
    for (const file of await listNotes(path.join(vault, blocksDir))) {
        if (!file.endsWith('.md')) {
            continue;
        }
        const name = path.basename(file, '.md');
        const code = typeCodeOf(name);
        if (!code && !all) {
            skip(file, 'no type code in its name (e.g. an overview note)', true);
            continue;
        }
        const twin = elements.get(name);
        if (twin && !all) {
            skip(file, `${rel(twin.file)} has the same name, and links cannot tell the two apart`, true);
            continue;
        }
        const note = readOrSkip(file, await fsp.readFile(file, 'utf8'));
        if (!note) {
            continue;
        }
        const mapped = code ? mapType(code, types) : { type: null };
        if (mapped.unknown) {
            report.unknownTypes.add(code);
        }
        if (!code) {
            warn(file, 'no type code in its name, so the block has no type: set one, or delete the block');
        }
        const el = { name, file, code, mapped, note, id: null };
        if (twin) {
            warn(file, `${rel(twin.file)} has the same name; links in CVs go to that one, not this`);
            loose.push(el);
        } else {
            elements.set(name, el);
        }
    }
    // Ids in name order, so bases are named before their variants and reruns give the same ids.
    for (const el of [...elements.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        el.id = newId('blocks', el.name, el.file);
    }
    for (const el of loose) {
        el.id = newId('blocks', el.name, el.file);
    }

    const assets = new Map(); // vault path -> blob name
    const blobNames = new Set(); // lowercased, as blob/ may be on a case-insensitive file system
    const blobNameFor = source => {
        if (!assets.has(source)) {
            const ext = path.extname(source);
            const stem = path.basename(source, ext);
            let name = stem + ext;
            for (let n = 2; blobNames.has(name.toLowerCase()); n++) {
                name = `${stem}-${n}${ext}`;
            }
            blobNames.add(name.toLowerCase());
            assets.set(source, name);
        }
        return assets.get(source);
    };
    const migrateValue = (value, file) => {
        if (Array.isArray(value)) {
            return value.map(v => migrateValue(v, file));
        }
        const m = typeof value === 'string' && /^!?\[\[([^\]]+)\]\]$/.exec(value.trim());
        if (!m) {
            return value;
        }
        const link = m[1].split('|')[0].split('#')[0].trim().replaceAll('\\', '/');
        const ext = path.extname(link);
        if (ext && ext !== '.md') {
            const source = findAttachment(link, file);
            if (!source) {
                warn(file, `attachment ${value} not found in the vault; kept as written`);
                return value;
            }
            return `/blob/${blobNameFor(source)}`;
        }
        warn(file, `the field value ${value} links to a note; it is kept as text`);
        return value;
    };

    // Once per note, so a base's warnings are not repeated for each of its variants.
    const blockDataCache = new Map();
    const blockData = el => {
        if (!blockDataCache.has(el)) {
            blockDataCache.set(el, readBlockData(el));
        }
        return blockDataCache.get(el);
    };
    const readBlockData = el => {
        const { note, file } = el;
        const fields = {};
        const top = {};
        for (const [key, value] of Object.entries(note.meta)) {
            if (OBSIDIAN_KEYS.includes(key)) {
                top[key] = value;
            } else {
                fields[key] = migrateValue(value, file);
            }
        }
        if (note.repeated.length) {
            warn(file, `fields given more than once became lists, as Dataview reads them: ${note.repeated.join(', ')}`);
        }
        if (note.lists.some(l => l.depth > 0)) {
            warn(file, 'nested list items are flattened, as v1 rendered them');
        }
        for (const line of note.ignored) {
            warn(file, `text outside lists and fields is not part of the block (v1 did not render it either): ${line}`);
        }
        if (note.unreadable) {
            top.remarks = unreadableRemark('frontmatter', note.unreadable.error, note.unreadable.text);
        }
        return { top, fields, content: toContent(note.lists) };
    };

    // A variant's base: the longest other element name it extends with " ...", of the same type code.
    const baseOf = el => {
        let best = null;
        for (const other of elements.values()) {
            if (el.code && other.code === el.code && other.name !== el.name && el.name.startsWith(`${other.name} `)
                && (!best || other.name.length > best.name.length)) {
                best = other;
            }
        }
        return best?.name ?? null;
    };

    const blocks = [];
    for (const el of [...elements.values(), ...loose]) {
        const { name } = el;
        const { top, fields, content } = blockData(el);
        const baseName = baseOf(el);
        let data;
        if (baseName) {
            const base = blockData(elements.get(baseName));
            // Only what differs from the base; fields the variant lacks are emptied, so it renders as before.
            const diff = {};
            for (const [k, v] of Object.entries(fields)) {
                if (!(k in base.fields) || !same(v, base.fields[k])) {
                    diff[k] = v;
                }
            }
            for (const k of Object.keys(base.fields)) {
                if (!(k in fields)) {
                    diff[k] = null;
                }
            }
            data = { title: titleOf(name), use: toLink(elements.get(baseName).id), ...top };
            if (Object.keys(diff).length) {
                data.fields = diff;
            }
            if (!same(content, base.content)) {
                data.content = content;
            }
            report.variants.push({ name, base: baseName });
        } else {
            data = el.mapped.type
                ? { type: el.mapped.type, ...(el.mapped.lang ? { lang: el.mapped.lang } : {}), ...top, fields, content }
                // No type to tell it by (only with --all): the note name says what it was.
                : { title: titleOf(name), ...top, fields, content };
            if (!Object.keys(fields).length) {
                delete data.fields;
            }
            if (!content.length) {
                delete data.content;
            }
        }
        blocks.push({ id: el.id, data, source: rel(el.file) });
        report.blocks.push({ name, id: el.id, type: el.mapped.type ?? 'no type', base: baseName });
    }

    const useOf = (target, file) => {
        const el = elements.get(linkTarget(target));
        if (!el) {
            warn(file, `[[${target}]] is not a block note in ${blocksDir}; kept as a link that does not resolve`);
            return toLink(linkTarget(target).replace(/\.icv$/, ''));
        }
        return toLink(el.id);
    };

    // ---------- pages
    const pageNotes = [];
    const layoutLangs = new Map(); // CV note name -> language of the template that renders it
    for (const file of await listNotes(path.join(vault, pagesDir))) {
        if (!file.endsWith('.md')) {
            continue;
        }
        const text = await fsp.readFile(file, 'utf8');
        let split;
        try {
            split = splitNote(text, { lenient: all });
        } catch (e) {
            skip(file, `its frontmatter is not valid YAML: ${e.reason ?? e.message}`, true);
            continue;
        }
        const { frontmatter: fm, body, unreadable } = split;
        const yamlIn = yamlCvIn(fm, body);
        if (fm.RenderFile !== undefined) {
            const target = /\[\[([^\]]+)\]\]/.exec(String(fm.RenderFile))?.[1];
            const template = /(?:getTemplate|initRenderer)\(\s*['"]template\/([\w-]+)['"]/.exec(text)?.[1];
            if (target && TEMPLATE_LANGS[template] && !path.relative(vault, file).includes('legacy')) {
                layoutLangs.set(linkTarget(target), TEMPLATE_LANGS[template]);
            }
            if (yamlIn !== 'frontmatter') { // a frontmatter CV can render itself
                skip(file, `layout${template ? ` (template ${template})` : ''}: its language is applied to the CV it renders; NewlineHeight and the lapisCV views are replaced by the theme`);
                continue;
            }
        }
        if (fm.SourceFile !== undefined || fm.TargetFile !== undefined) {
            skip(file, 'a v1 converter note');
            continue;
        }
        if (unreadable) {
            warn(file, `its frontmatter is not valid YAML (${unreadable.error}); it is kept in remarks`);
        }
        pageNotes.push({ file, text, fm, body, yamlIn, unreadable });
    }

    const pages = [];
    for (const { file, text, fm, body, yamlIn, unreadable } of pageNotes) {
        const name = path.basename(file, '.md');
        const w = message => warn(file, message);
        let data;
        if (yamlIn) {
            data = yamlIn === 'frontmatter' ? convertCv(fm, body, file, w) : yamlCv(body, file, w);
        } else {
            const note = readNote(text, { lenient: all });
            let groups = note.links.filter(g => g.targets.length);
            if (!groups.length && !all) {
                skip(file, 'no headings followed by [[links]], so v1 rendered no sections from it (e.g. an overview page)', true);
                continue;
            }
            if (!groups.length) {
                // An old CV: [[links]] to blocks, divided by `---`. Each run of them is a section without a title.
                groups = note.runs
                    .map(targets => ({ heading: null, targets: targets.filter(t => elements.has(t)) }))
                    .filter(g => g.targets.length);
                w(groups.length
                    ? `no headings followed by [[links]]; its ${groups.length} runs of links to blocks, divided by ---, are sections without titles`
                    : 'no headings followed by [[links]], and no links to blocks, so the page has no sections (v1 rendered none either)');
                const others = note.runs.flat().filter(t => !elements.has(t));
                if (groups.length && others.length) {
                    w(`links to notes that are not blocks are left out: ${[...new Set(others)].map(t => `[[${t}]]`).join(', ')}`);
                }
            }
            data = {
                sections: groups.map(g => {
                    let title = g.heading;
                    let options;
                    if (g.heading?.startsWith('0x')) {
                        title = note.meta[g.heading] ?? null;
                        const raw = note.meta[`${g.heading}.options`];
                        if (raw) {
                            try {
                                options = toSectionOptions(JSON.parse(raw), w);
                            } catch (e) {
                                w(`the options of section ${g.heading} are not valid JSON and are dropped: ${raw}`);
                            }
                        }
                    }
                    const section = {};
                    if (title) {
                        section.title = String(title);
                    }
                    if (options) {
                        section.options = options;
                    }
                    section.blocks = g.targets.map(t => ({ use: useOf(t, file) }));
                    return section;
                }),
            };
        }
        if (!data) {
            continue;
        }
        // The language: the template of the layout that rendered it, else what most of its blocks are in.
        let lang = layoutLangs.get(name);
        if (!lang) {
            const counts = {};
            for (const s of data.sections) {
                for (const b of s?.blocks ?? []) {
                    const el = b?.use ? [...elements.values()].find(e => toLink(e.id) === b.use) : null;
                    const l = el?.mapped.lang;
                    if (l) {
                        counts[l] = (counts[l] ?? 0) + 1;
                    }
                }
            }
            const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
            lang = ranked[0]?.[0];
            if (ranked.length > 1) {
                w(`its blocks are in ${ranked.map(([l, n]) => `${l} (${n})`).join(', ')}; lang is ${lang}, ${ranked[1][1] === ranked[0][1] ? 'the first of a tie: change it if needed' : 'the most used'}`);
            }
        }
        const { remarks, ...rest } = data;
        const page = { type: 'cv', title: titleOf(name) };
        if (lang) {
            page.lang = lang;
        }
        const allRemarks = joinRemarks(unreadable && unreadableRemark('frontmatter', unreadable.error, unreadable.text), remarks);
        if (allRemarks) {
            page.remarks = allRemarks;
        }
        Object.assign(page, rest);
        const id = newId('pages', name, file);
        pages.push({ id, data: page, source: rel(file) });
        report.pages.push({ name, id, lang: lang ?? null, format: yamlIn ? 'YAML' : 'Markdown' });
    }

    function yamlCv(body, file, w) {
        let cv;
        try {
            cv = yaml.load(body, { schema: yaml.CORE_SCHEMA });
        } catch (e) {
            if (!all) {
                skip(file, `a YAML CV that cannot be read: ${e.reason ?? e.message}`, true);
                return null;
            }
            w(`its YAML cannot be read (${e.reason ?? e.message}), so the page has no sections; the YAML is kept in remarks`);
            return { remarks: unreadableRemark('CV', e.reason ?? e.message, body), sections: [] };
        }
        return convertCv(cv, body, file, w);
    }

    function convertCv(cv, body, file, w) {
        if (!isMapping(cv) || !Array.isArray(cv.sections)) {
            if (!all) {
                skip(file, 'a YAML CV without a `sections` list', true);
                return null;
            }
            w('the YAML CV has no `sections` list, so the page has no sections');
            if (!isMapping(cv)) {
                return { remarks: `v1 CV that is not a YAML mapping:\n${body}`, sections: [] };
            }
            cv = { ...cv, sections: [] };
        }
        const mapEntry = entry => {
            if (!isMapping(entry)) {
                return entry;
            }
            let out = { ...entry };
            if (out.use !== undefined) {
                out.use = useOf(/^\s*\[\[([^\]]+)\]\]\s*$/.exec(String(out.use))?.[1] ?? String(out.use), file);
            }
            if (out.type !== undefined && out.raw === undefined) {
                const mapped = mapType(String(out.type), types);
                if (mapped.unknown) {
                    report.unknownTypes.add(String(out.type));
                }
                out.type = mapped.type;
            }
            // v1 entries override fields under `meta`.
            if (Object.hasOwn(out, 'meta')) {
                const { meta, ...rest } = out;
                out = { ...rest, fields: isMapping(meta) ? Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, migrateValue(v, file)])) : meta };
            }
            return out;
        };
        const data = {
            sections: cv.sections.map(s => {
                if (!isMapping(s)) {
                    return s;
                }
                const section = {};
                if (s.title) {
                    section.title = String(s.title);
                }
                const options = toSectionOptions(s.options, w);
                if (options) {
                    section.options = options;
                }
                section.blocks = (Array.isArray(s.blocks) ? s.blocks : []).map(mapEntry);
                return section;
            }),
        };
        if (isMapping(cv.settings)) {
            const exclude = {};
            const field = f => {
                const dot = f.indexOf('.');
                return dot > 0 ? `${mapType(f.slice(0, dot), types).type}.${f.slice(dot + 1)}` : f;
            };
            if (Array.isArray(cv.settings.hiddenMeta) && cv.settings.hiddenMeta.length) {
                exclude.fields = [...new Set(cv.settings.hiddenMeta.map(String).map(field))];
            }
            if (Array.isArray(cv.settings.hiddenTypes) && cv.settings.hiddenTypes.length) {
                exclude.types = [...new Set(cv.settings.hiddenTypes.map(t => mapType(String(t), types).type))];
            }
            if (exclude.types) {
                w('settings.references.exclude.types (v1 hiddenTypes) now names v2 types, which cover every language (PRFEN and PRFZH are both "profile")');
            }
            if (Object.keys(exclude).length) {
                data.settings = { references: { exclude } };
            }
        }
        if (isMapping(cv.references)) {
            // Rebuilt from the migrated blocks after writing; these copies are kept only for blocks that are missing.
            data.references = Object.fromEntries(Object.entries(cv.references).map(([key, value]) => [
                useOf(/^\s*\[\[([^\]]+)\]\]\s*$/.exec(key)?.[1] ?? key, file),
                isMapping(value) ? { ...value, type: mapType(String(value.type), types).type } : value,
            ]));
        }
        const unknownKeys = Object.keys(cv).filter(k => !['type', 'sections', 'settings', 'references', 'RenderFile'].includes(k));
        if (unknownKeys.length) {
            w(`top-level keys that are not part of the CV are dropped: ${unknownKeys.join(', ')}`);
        }
        return data;
    }

    report.assets = [...assets].map(([from, name]) => ({ from: rel(from), name }));
    report.unknownTypes = [...report.unknownTypes].sort();
    return { blocks, pages, assets: [...assets].map(([from, name]) => ({ from, name })), report };
}
