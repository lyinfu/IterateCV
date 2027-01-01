// Format 2 → 3:
//   - the options the app reads go under `options.icv`: a page's `theme`, and
//     a section's `sort`, `compact` and `class`; every other option is left
//     where it is, for the theme
//   - the page type `cv` is named `_cv`, in pages (`type`) and themes (`pageType`)
//   - each block type gets `roles` in its type.yml, unless it has them: the
//     fields the app read by name (FormalName, StartDate, EndDate, EventDate)
//     that the type's skeleton, schema or blocks have
//   - templates read `options.icv.<key>` for those keys
//
// Names are spelled out here rather than taken from the app, so this step
// stays as it is when later formats change them again.
//
// Files are edited as text, so comments and formatting are kept. Each edit is
// checked by parsing the result: when it does not give the data expected, the
// file is written out whole instead, and the plan says so.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dumpYaml, parseYaml, splitFrontmatter } from '../record.js';
import { sameData } from '../resolve.js';
import { spliceTopLevelKey } from '../top-level-key.js';

const EXT = '.icv.md';
const REWRITTEN_WHOLE = 'written out whole: comments and formatting in it are not kept';
const APP_KEY = 'icv';
const PAGE_KEYS = ['theme'];
const SECTION_KEYS = ['sort', 'compact', 'class'];
const OLD_PAGE_TYPE = 'cv';
const NEW_PAGE_TYPE = '_cv';
const ROLE_FIELDS = { title: 'FormalName', start: 'StartDate', end: 'EndDate', date: 'EventDate' };

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const indentOf = line => line.length - line.trimStart().length;
const isBlankOrComment = line => /^\s*(#.*)?$/.test(line);

export const FORMAT_3 = {
    from: 2,
    to: 3,
    summary: 'options.icv, cv → _cv, roles',
    checks: [
        'Your own templates are changed only where they read `options.theme`, `options.sort`, `options.compact` or `options.class` (now under `options.icv`); check them for other spellings, such as `options["sort"]`.',
        'A page type of your own, in definitions/pages/, is not changed: its schema.json now says which keys go under `options.icv`, for its pages and their sections.',
    ],
    plan: planFormat3,
};

async function planFormat3(root) {
    const pages = await recordFiles(root, 'pages');
    const blocks = await recordFiles(root, 'blocks');
    return [
        ...planPages(pages),
        ...await planThemes(root),
        ...await planRoles(root, [...pages, ...blocks]),
        ...await planTemplates(root),
    ];
}

async function listDir(dir) {
    try {
        return await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
        if (e.code === 'ENOENT') {
            return [];
        }
        throw e;
    }
}

const subdirs = async dir => (await listDir(dir)).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort();

async function readIfExists(file) {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch (e) {
        if (e.code === 'ENOENT') {
            return undefined;
        }
        throw e;
    }
}

/** A collection's records, as {path, text, data}; `data` is undefined when the frontmatter cannot be read. */
async function recordFiles(root, collection) {
    const files = (await listDir(path.join(root, 'data', collection)))
        .filter(e => e.isFile() && e.name.endsWith(EXT) && !e.name.startsWith('.'))
        .map(e => e.name)
        .sort();
    return Promise.all(files.map(async file => {
        const rel = `data/${collection}/${file}`;
        const text = await fsp.readFile(path.join(root, rel), 'utf8');
        let parts;
        let data;
        try {
            parts = splitFrontmatter(text);
            data = parseYaml(parts.yaml);
        } catch {
            // Reported by planPages for pages; blocks are only read for the fields they use.
        }
        return { path: rel, text, parts, data };
    }));
}

/** `options` with `keys` moved under `icv`, where the first of them was; throws when one is there already. */
function nested(options, keys, where) {
    if (!isMapping(options) || !keys.some(key => Object.hasOwn(options, key))) {
        return options;
    }
    const app = options[APP_KEY] === undefined ? {} : options[APP_KEY];
    if (!isMapping(app)) {
        throw new Error(`${where}: "options.${APP_KEY}" is not a mapping; rename it, then upgrade`);
    }
    const out = {};
    for (const [key, value] of Object.entries(options)) {
        if (!keys.includes(key)) {
            if (key !== APP_KEY) {
                out[key] = value;
            }
            continue;
        }
        if (Object.hasOwn(app, key)) {
            throw new Error(`${where}: has both "options.${key}" and "options.${APP_KEY}.${key}"; keep one, then upgrade`);
        }
        out[APP_KEY] ??= { ...app };
        out[APP_KEY][key] = value;
    }
    return out;
}

/** A page's data in format 3. */
export function upgradePageData(data, where) {
    const out = { ...data };
    if (out.type === OLD_PAGE_TYPE) {
        out.type = NEW_PAGE_TYPE;
    }
    if (out.options !== undefined) {
        out.options = nested(out.options, PAGE_KEYS, where);
    }
    if (Array.isArray(out.sections)) {
        out.sections = out.sections.map((section, si) => (isMapping(section) && section.options !== undefined
            ? { ...section, options: nested(section.options, SECTION_KEYS, `${where}, section ${si + 1}`) }
            : section));
    }
    return out;
}

/**
 * `lines` with the keys the app reads moved under `icv:` in every block-style
 * `options:` mapping: `theme` in a top-level one, `sort`, `compact` and
 * `class` in one inside a section. Flow-style ones are left as they are.
 */
function nestOptionLines(lines) {
    const out = [...lines];
    for (let i = out.length - 1; i >= 0; i--) {
        const m = /^(\s*(?:-\s+)*)(["']?)options\2\s*:\s*(#.*)?$/.exec(out[i]);
        if (!m) {
            continue;
        }
        const column = m[1].length;
        let end = i + 1;
        while (end < out.length && (isBlankOrComment(out[end]) || indentOf(out[end]) > column)) {
            end++;
        }
        while (end - 1 > i && isBlankOrComment(out[end - 1])) {
            end--;
        }
        const first = out.slice(i + 1, end).find(line => !isBlankOrComment(line));
        if (first === undefined || indentOf(first) <= column) {
            continue;
        }
        const childIndent = indentOf(first);
        const keys = column === 0 ? PAGE_KEYS : SECTION_KEYS;
        const spans = [];
        for (let at = i + 1; at < end; at++) {
            const key = /^\s*(["']?)([^"':#]+)\1\s*:/.exec(out[at]);
            if (indentOf(out[at]) !== childIndent || !key) {
                continue;
            }
            let stop = at + 1;
            while (stop < end && (isBlankOrComment(out[stop]) || indentOf(out[stop]) > childIndent)) {
                stop++;
            }
            // Comments right before the next key belong to it.
            while (stop - 1 > at && isBlankOrComment(out[stop - 1])) {
                stop--;
            }
            spans.push({ key: key[2].trim(), start: at, end: stop });
        }
        const moved = spans.filter(s => keys.includes(s.key));
        if (!moved.length || spans.some(s => s.key === APP_KEY)) {
            continue;
        }
        const step = ' '.repeat(childIndent - column);
        const nestedLines = [`${' '.repeat(childIndent)}${APP_KEY}:`, ...moved.flatMap(s => out.slice(s.start, s.end).map(line => (line ? step + line : line)))];
        const kept = [];
        for (let at = i + 1; at < end; at++) {
            const span = moved.find(s => at >= s.start && at < s.end);
            if (span && at === moved[0].start) {
                kept.push(...nestedLines);
            }
            if (!span) {
                kept.push(out[at]);
            }
        }
        out.splice(i + 1, end - i - 1, ...kept);
    }
    return out;
}

/** The edited text when it parses to `expected`, else `expected` written out, with a note. */
function checkedYaml(edited, expected) {
    try {
        if (sameData(parseYaml(edited), expected)) {
            return { text: edited };
        }
    } catch {
        // Falls through to writing it out whole.
    }
    return { text: dumpYaml(expected), note: REWRITTEN_WHOLE };
}

const renamePageType = (text, key) => text.replace(
    new RegExp(`^(${key}[ \\t]*:[ \\t]*)(["']?)${OLD_PAGE_TYPE}\\2([ \\t]*(?:#.*)?)$`, 'm'),
    `$1$2${NEW_PAGE_TYPE}$2$3`,
);

/** A page's text in format 3, or null when it needs no change. */
export function upgradePageText({ path: where, text, parts, data }) {
    if (data === undefined) {
        return { text, note: 'its frontmatter cannot be read: nothing was changed; fix it, then check its options and type' };
    }
    if (!isMapping(data)) {
        return null;
    }
    const expected = upgradePageData(data, where);
    if (sameData(expected, data)) {
        return null;
    }
    const edited = nestOptionLines(renamePageType(parts.yaml, 'type').split('\n')).join('\n');
    const { text: yaml, note } = checkedYaml(edited, expected);
    const upgraded = `---\n${yaml.replace(/\s+$/, '')}\n---\n${parts.body}`;
    return note ? { text: upgraded, note } : { text: upgraded };
}

function planPages(pages) {
    const changes = [];
    for (const page of pages) {
        const upgraded = upgradePageText(page);
        if (upgraded) {
            changes.push({ op: 'write', path: page.path, before: page.text, ...upgraded });
        }
    }
    return changes;
}

async function planThemes(root) {
    const changes = [];
    for (const id of await subdirs(path.join(root, 'definitions', 'themes'))) {
        const rel = `definitions/themes/${id}/theme.yml`;
        const before = await readIfExists(path.join(root, rel));
        if (before === undefined) {
            continue;
        }
        const info = parseYaml(before);
        if (!isMapping(info) || info.pageType !== OLD_PAGE_TYPE) {
            continue;
        }
        changes.push({ op: 'write', path: rel, before, ...checkedYaml(renamePageType(before, 'pageType'), { ...info, pageType: NEW_PAGE_TYPE }) });
    }
    return changes;
}

/** The field names blocks of each type have, from records and the entries written in pages. */
function fieldsByType(records) {
    const byType = new Map();
    const add = item => {
        if (isMapping(item) && typeof item.type === 'string' && isMapping(item.fields)) {
            const names = byType.get(item.type) ?? new Set();
            Object.keys(item.fields).forEach(name => names.add(name));
            byType.set(item.type, names);
        }
    };
    for (const { data } of records) {
        add(data);
        for (const section of Array.isArray(data?.sections) ? data.sections : []) {
            (Array.isArray(section?.blocks) ? section.blocks : []).forEach(add);
        }
    }
    return byType;
}

/** The roles a block type gets: those whose field its skeleton, schema or blocks have. */
export function legacyRoles(info, schema, used = new Set()) {
    const names = new Set([
        ...Object.keys(isMapping(info?.skeleton?.fields) ? info.skeleton.fields : {}),
        ...Object.keys(isMapping(schema?.properties?.fields?.properties) ? schema.properties.fields.properties : {}),
        ...used,
    ]);
    return Object.fromEntries(Object.entries(ROLE_FIELDS).filter(([, field]) => names.has(field)));
}

async function planRoles(root, records) {
    const changes = [];
    const used = fieldsByType(records);
    for (const id of await subdirs(path.join(root, 'definitions', 'blocks'))) {
        const rel = `definitions/blocks/${id}/type.yml`;
        const before = await readIfExists(path.join(root, rel));
        const info = before === undefined ? {} : parseYaml(before) ?? {};
        if (!isMapping(info) || info.roles !== undefined) {
            continue;
        }
        const schemaText = await readIfExists(path.join(root, 'definitions', 'blocks', id, 'schema.json'));
        let schema = null;
        try {
            schema = schemaText === undefined ? null : JSON.parse(schemaText);
        } catch {
            // A schema that cannot be read is reported by the app; its fields are not counted.
        }
        const roles = legacyRoles(info, schema, used.get(id));
        if (!Object.keys(roles).length) {
            continue;
        }
        const lines = ['roles:', ...Object.entries(roles).map(([role, field]) => `  ${role}: ${field}`)];
        const edited = spliceTopLevelKey(before ?? '', 'roles', lines, { before: ['skeleton'] });
        changes.push({ op: 'write', path: rel, before: before ?? null, ...checkedYaml(edited, { ...info, roles }) });
    }
    return changes;
}

async function walkTemplates(dir, relative = '') {
    const files = [];
    for (const entry of await listDir(path.join(dir, relative))) {
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            files.push(...await walkTemplates(dir, rel));
        } else if (entry.isFile() && rel.endsWith('.njk')) {
            files.push(rel);
        }
    }
    return files.sort();
}

/** A template's text in format 3: the keys the app reads are under `options.icv`. */
export function upgradeTemplate(text) {
    return text.replace(new RegExp(`\\boptions\\.(${[...PAGE_KEYS, ...SECTION_KEYS].join('|')})\\b`, 'g'), `options.${APP_KEY}.$1`);
}

async function planTemplates(root) {
    const dir = path.join(root, 'definitions');
    const changes = [];
    for (const rel of await walkTemplates(dir)) {
        const before = await fsp.readFile(path.join(dir, rel), 'utf8');
        const text = upgradeTemplate(before);
        if (text !== before) {
            changes.push({ op: 'write', path: `definitions/${rel}`, before, text });
        }
    }
    return changes;
}
