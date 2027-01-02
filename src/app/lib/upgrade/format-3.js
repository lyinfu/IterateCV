// Format 2 → 3:
//   - the options the app reads go under `options.icv`: a page's `theme`, and
//     a section's `sort`, `compact` and `class`; every other option is left
//     where it is, for the theme
//   - a page's `settings.hiddenFields` and `settings.hiddenTypes` become
//     `settings.references.exclude.fields` and `.types`: they only ever said
//     what is left out of the page's `references`, never what is hidden when
//     it renders
//   - the page type `cv` is named `_cv`, in pages (`type`) and themes (`pageType`)
//   - each block type gets `roles` in its type.yml, unless it has them: the
//     fields the app read by name (FormalName, StartDate, EndDate, EventDate)
//     that the type's skeleton, schema or blocks have
//   - an empty `sort:` in a section, which meant date order, is `sort: date`
//   - a page with no theme, which used the database's own `default` theme,
//     says so, unless config.yaml names another default; the app's is now `_default`
//   - templates read `options.icv.<key>` for those keys: those under
//     definitions/, the files themes name, and what they import or include
//
// Pages are upgraded where they are kept: data/pages, and the trash, so a
// page restored later is in the new format too. Names are spelled out here
// rather than taken from the app, so this step stays as it is when later
// formats change them again.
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
const OLD_DEFAULT_THEME = 'default';
const NEW_DEFAULT_THEME = '_default';
const DATE_SORT = 'date';
const TRASH_DIR = '.icv-trash';
const OLD_SETTINGS = { hiddenFields: 'fields', hiddenTypes: 'types' };

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const indentOf = line => line.length - line.trimStart().length;
const isBlankOrComment = line => /^\s*(#.*)?$/.test(line);

export const FORMAT_3 = {
    from: 2,
    to: 3,
    summary: 'options.icv, cv → _cv, roles, settings.references.exclude',
    checks: [
        'Your own templates are changed only where they read `options.theme`, `options.sort`, `options.compact` or `options.class` (now under `options.icv`); check them for other spellings, such as `options["sort"]`, and the notes on pages that set one of these keys for themselves.',
        'A page type of your own, in definitions/pages/, is not changed: its schema.json now says which keys go under `options.icv`, for its pages and their sections.',
        'Pages kept outside the database, such as copies written by `port`, are not changed: the doctor names their old settings once they are back in it.',
    ],
    plan: planFormat3,
};

/** `defaultTheme` is config.yaml's `general.defaultTheme`; left out, the app's. */
async function planFormat3(root, { defaultTheme = NEW_DEFAULT_THEME } = {}) {
    const pages = [...await recordFiles(root, 'pages'), ...await trashedRecordFiles(root, 'pages')];
    const blocks = await recordFiles(root, 'blocks');
    const keepsTheme = defaultTheme === NEW_DEFAULT_THEME && await readIfExists(path.join(root, 'definitions', 'themes', OLD_DEFAULT_THEME, 'theme.yml')) !== undefined;
    return [
        ...planPages(pages, { theme: keepsTheme ? OLD_DEFAULT_THEME : null }),
        ...await planThemes(root),
        ...await planRoles(root, [...pages, ...blocks]),
        ...await planTemplates(root, pages),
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
async function recordFiles(root, collection, dir = `data/${collection}`) {
    const files = (await listDir(path.join(root, dir)))
        .filter(e => e.isFile() && e.name.endsWith(EXT) && !e.name.startsWith('.'))
        .map(e => e.name)
        .sort();
    return Promise.all(files.map(async file => {
        const rel = `${dir}/${file}`;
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

/** A collection's records in the trash, one folder per deletion, oldest first. */
async function trashedRecordFiles(root, collection) {
    const records = [];
    for (const deletedAt of await subdirs(path.join(root, TRASH_DIR, collection))) {
        records.push(...await recordFiles(root, collection, `${TRASH_DIR}/${collection}/${deletedAt}`));
    }
    return records;
}

/**
 * A page's `settings` in format 3: the old keys become `references.exclude`,
 * in the place of the first of them. Null when it has neither.
 */
export function upgradeSettings(settings, where) {
    if (!isMapping(settings) || !Object.keys(OLD_SETTINGS).some(key => Object.hasOwn(settings, key))) {
        return null;
    }
    const references = settings.references ?? {};
    if (!isMapping(references) || (references.exclude !== undefined && !isMapping(references.exclude))) {
        throw new Error(`${where}: settings.references is not a mapping with an "exclude" mapping; fix it, then upgrade`);
    }
    const exclude = { ...references.exclude };
    for (const [oldKey, newKey] of Object.entries(OLD_SETTINGS)) {
        if (!Object.hasOwn(settings, oldKey)) {
            continue;
        }
        if (Object.hasOwn(exclude, newKey)) {
            throw new Error(`${where}: has both settings.${oldKey} and settings.references.exclude.${newKey}; keep one, then upgrade`);
        }
        exclude[newKey] = settings[oldKey];
    }
    const upgraded = {};
    for (const [key, value] of Object.entries(settings)) {
        if (Object.hasOwn(OLD_SETTINGS, key) || key === 'references') {
            upgraded.references ??= { ...references, exclude };
        } else {
            upgraded[key] = value;
        }
    }
    return upgraded;
}

/** Whether the lines of the top-level `settings` key hold a comment. */
function hasCommentsInSettings(yaml) {
    const lines = yaml.split('\n');
    const start = lines.findIndex(line => /^(["']?)settings\1\s*:/.test(line));
    for (let i = start + 1; start >= 0 && i < lines.length && !/^[^\s#-]/.test(lines[i]); i++) {
        if (/^\s*#/.test(lines[i]) || /\s#/.test(lines[i])) {
            return true;
        }
    }
    return false;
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

const hasTheme = data => isMapping(data.options) && (Object.hasOwn(data.options, 'theme') || (isMapping(data.options[APP_KEY]) && Object.hasOwn(data.options[APP_KEY], 'theme')));

/** A section's options in format 3: an empty `sort` was date order. */
function upgradeSectionOptions(options, where) {
    const out = nested(options, SECTION_KEYS, where);
    if (isMapping(out?.[APP_KEY]) && Object.hasOwn(out[APP_KEY], 'sort') && out[APP_KEY].sort === null) {
        return { ...out, [APP_KEY]: { ...out[APP_KEY], sort: DATE_SORT } };
    }
    return out;
}

/** A page's data in format 3; `theme` is written into a page that has none. */
export function upgradePageData(data, where, { theme = null } = {}) {
    const out = { ...data };
    if (out.type === OLD_PAGE_TYPE) {
        out.type = NEW_PAGE_TYPE;
    }
    if (out.options !== undefined) {
        out.options = nested(out.options, PAGE_KEYS, where);
    }
    if (theme && (out.options === undefined || isMapping(out.options)) && !hasTheme(data)) {
        const options = out.options ?? {};
        const app = isMapping(options[APP_KEY]) ? options[APP_KEY] : {};
        out.options = { ...options, [APP_KEY]: { ...app, theme } };
    }
    if (Array.isArray(out.sections)) {
        out.sections = out.sections.map((section, si) => (isMapping(section) && section.options !== undefined
            ? { ...section, options: upgradeSectionOptions(section.options, `${where}, section ${si + 1}`) }
            : section));
    }
    const settings = upgradeSettings(out.settings, where);
    if (settings) {
        out.settings = settings;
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
        const movedLines = s => {
            const lines = out.slice(s.start, s.end);
            // An empty sort, alone on its line, was date order.
            if (s.key === 'sort' && lines.filter(line => !isBlankOrComment(line)).length === 1) {
                lines[0] = lines[0].replace(/^(\s*["']?sort["']?\s*:)(?:[ \t]+(?:null|Null|NULL|~))?([ \t]*(?:#.*)?)$/, `$1 ${DATE_SORT}$2`);
            }
            return lines;
        };
        const nestedLines = [`${' '.repeat(childIndent)}${APP_KEY}:`, ...moved.flatMap(s => movedLines(s).map(line => (line ? step + line : line)))];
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

/** `yaml` with `theme` under a top-level `options.icv`, which it does not have yet. */
function withThemeLines(yaml, theme) {
    const lines = yaml.split('\n');
    const at = lines.findIndex(line => /^(["']?)options\1\s*:\s*(#.*)?$/.test(line));
    if (at === -1) {
        return spliceTopLevelKey(yaml, 'options', ['options:', `  ${APP_KEY}:`, `    theme: ${theme}`], { before: ['sections'] });
    }
    const first = lines.slice(at + 1).find(line => !isBlankOrComment(line));
    const indent = first && indentOf(first) > 0 ? ' '.repeat(indentOf(first)) : '  ';
    lines.splice(at + 1, 0, `${indent}${APP_KEY}:`, `${indent}${indent}theme: ${theme}`);
    return lines.join('\n');
}

/** A page's text in format 3, or null when it needs no change; see upgradePageData for `theme`. */
export function upgradePageText({ path: where, text, parts, data }, { theme = null } = {}) {
    if (data === undefined) {
        return { text, note: 'its frontmatter cannot be read: nothing was changed; fix it, then check its options and type' };
    }
    if (!isMapping(data)) {
        return null;
    }
    const expected = upgradePageData(data, where, { theme });
    if (sameData(expected, data)) {
        return null;
    }
    let edited = nestOptionLines(renamePageType(parts.yaml, 'type').split('\n')).join('\n');
    const pinned = theme && !hasTheme(data) && isMapping(expected.options?.[APP_KEY]) && expected.options[APP_KEY].theme === theme;
    if (pinned) {
        edited = withThemeLines(edited, theme);
    }
    const settingsMoved = !sameData(expected.settings, data.settings);
    if (settingsMoved) {
        edited = spliceTopLevelKey(edited, 'settings', dumpYaml({ settings: expected.settings }).replace(/\s+$/, '').split('\n'));
    }
    const { text: yaml, note } = checkedYaml(edited, expected);
    const upgraded = `---\n${yaml.replace(/\s+$/, '')}\n---\n${parts.body}`;
    const notes = [
        note,
        pinned && `its theme was the default, your own "${theme}": it now says so, as the app's default is "${NEW_DEFAULT_THEME}"`,
        !note && settingsMoved && hasCommentsInSettings(parts.yaml) && 'settings written out again: comments inside them are not kept',
    ].filter(Boolean);
    return notes.length ? { text: upgraded, note: notes.join('; ') } : { text: upgraded };
}

function planPages(pages, options) {
    const changes = [];
    for (const page of pages) {
        const upgraded = upgradePageText(page, options);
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

/** The files themes name as their layout or block templates, relative to the database, when they are in it. */
async function themeTemplateFiles(root) {
    const files = [];
    for (const id of await subdirs(path.join(root, 'definitions', 'themes'))) {
        const dir = path.join(root, 'definitions', 'themes', id);
        let info;
        try {
            info = parseYaml(await readIfExists(path.join(dir, 'theme.yml')) ?? '');
        } catch {
            continue;
        }
        const named = [info?.layout, ...Object.values(isMapping(info?.templates) ? info.templates : {})];
        for (const file of named.filter(f => typeof f === 'string' && f)) {
            const rel = path.relative(root, path.resolve(dir, file));
            if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
                files.push(rel.split(path.sep).join('/'));
            }
        }
    }
    return files;
}

const TEMPLATE_REFERENCE = /\{%-?\s*(?:import|include|extends|from)\s+(["'])([^"']+)\1/g;

/** The database's templates: those under definitions/ and those themes name, with what they import or include from inside the database. */
async function templateFiles(root) {
    const queue = [...(await walkTemplates(path.join(root, 'definitions'))).map(rel => `definitions/${rel}`), ...await themeTemplateFiles(root)];
    const found = new Map();
    while (queue.length) {
        const rel = queue.shift();
        if (found.has(rel)) {
            continue;
        }
        const text = await readIfExists(path.join(root, rel));
        if (text === undefined) {
            continue;
        }
        found.set(rel, text);
        for (const [, , name] of text.matchAll(TEMPLATE_REFERENCE)) {
            const referenced = path.posix.normalize(`definitions/${name}`);
            if (!referenced.startsWith('../') && !path.posix.isAbsolute(referenced)) {
                queue.push(referenced);
            }
        }
    }
    return [...found].sort(([a], [b]) => a.localeCompare(b));
}

/** A template's text in format 3: the keys the app reads are under `options.icv`. */
export function upgradeTemplate(text) {
    return text.replace(templateKeys(), `options.${APP_KEY}.$1`);
}

const templateKeys = () => new RegExp(`\\boptions\\.(${[...PAGE_KEYS, ...SECTION_KEYS].join('|')})\\b`, 'g');

/** The pages that set one of the section keys in their own options, where format 2 left it for templates; by key. */
function pagesOwningKeys(pages) {
    const byKey = new Map();
    for (const { path: where, data } of pages) {
        const options = isMapping(data) && isMapping(data.options) ? data.options : {};
        for (const key of SECTION_KEYS.filter(k => Object.hasOwn(options, k))) {
            byKey.set(key, [...byKey.get(key) ?? [], where]);
        }
    }
    return byKey;
}

async function planTemplates(root, pages) {
    const owners = pagesOwningKeys(pages);
    const changes = [];
    for (const [rel, before] of await templateFiles(root)) {
        const text = upgradeTemplate(before);
        if (text === before) {
            continue;
        }
        const read = new Set([...before.matchAll(templateKeys())].map(m => m[1]));
        const notes = [...read].filter(key => owners.has(key)).map(key =>
            `it read options.${key}, now options.${APP_KEY}.${key}; ${owners.get(key).join(', ')} set${owners.get(key).length === 1 ? 's' : ''} its own "${key}" in the page's options, which is not moved: if this template meant that one, read options.${key} again`);
        changes.push({ op: 'write', path: rel, before, text, ...(notes.length ? { note: notes.join('; ') } : {}) });
    }
    return changes;
}
