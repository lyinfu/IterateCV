// Format 1 → 2:
//   - `meta/` becomes `definitions/`, and its `types/` becomes `blocks/`
//   - records are named `<id>.icv.md` (was `.yml.md`), linked as `[[id.icv]]`
//     (was `[[id.yml]]`, `[[id.yml.md]]` or `[[id]]`); only links to the
//     database's own records are renamed
//   - a block's `meta` (and a page entry's, and a reference copy's) becomes
//     `fields`; `settings.hiddenMeta` becomes `hiddenFields`
//   - every record whose frontmatter can be read gets `metadata.created`,
//     from its file's time; keys already under `metadata` are kept
//   - templates read `block.fields`; schemas and skeletons say `fields`
//   - themes say which page type they are for: `pageType: cv`
//
// Names are spelled out here rather than taken from the app, so this step
// stays as it is when later formats change them again.
//
// Files are edited as text, so comments and formatting are kept. Each edit is
// checked by parsing the result: when it does not give the data expected
// (say, a content heading called "meta"), the file is written out whole
// instead, and the plan says so.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dumpYaml, parseYaml, splitFrontmatter } from '../record.js';
import { sameData } from '../resolve.js';
import { appendToTopLevelKey, spliceTopLevelKey } from '../top-level-key.js';

const OLD_EXT = '.yml.md';
const NEW_EXT = '.icv.md';
const REWRITTEN_WHOLE = 'written out whole: comments and formatting in it are not kept';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export const FORMAT_2 = {
    from: 1,
    to: 2,
    summary: 'meta → fields, meta/ → definitions/, .yml.md → .icv.md, metadata.created, pageType',
    checks: [
        'Notes outside the database that link to records as [[id.yml]] or [[id]] are not changed: after the upgrade they need [[id.icv]].',
        'Your own templates are changed only where they read `block.meta` (now `block.fields`); check them for other uses of `meta`, such as `settings.hiddenMeta` (now `hiddenFields`).',
    ],
    plan: planFormat2,
};

async function planFormat2(root, { source = root } = {}) {
    return [...await planDefinitions(root), ...await planRecords(root, source)];
}

/**
 * `text` with the links format 1 read as links to the records named in `ids`
 * (`[[id]]`, `[[id.yml]]`, `[[id.yml.md]]`, spaces around the name ignored)
 * spelled `[[id.icv]]`, keeping their folders and `#heading` / `|alias` parts.
 */
export function renameLinks(text, ids) {
    return text.replace(/\[\[([^[\]|#]+?)((?:[#|][^\]]*)?)\]\]/g, (link, target, rest) => {
        const name = target.trim();
        const folders = name.slice(0, name.lastIndexOf('/') + 1);
        const id = name.slice(folders.length).replace(/\.yml(?:\.md)?$/, '');
        return ids.has(id) ? `[[${folders}${id}.icv${rest}]]` : link;
    });
}

/** A copy of `mapping` with key `from` named `to`, in the same place; throws when both are there. */
function renameKey(mapping, from, to, where) {
    if (!isMapping(mapping) || !Object.hasOwn(mapping, from)) {
        return mapping;
    }
    if (Object.hasOwn(mapping, to)) {
        throw new Error(`${where}: has both "${from}" and "${to}"; keep one, then upgrade`);
    }
    return Object.fromEntries(Object.entries(mapping).map(([k, v]) => [k === from ? to : k, v]));
}

function deepRenameLinks(value, ids) {
    if (typeof value === 'string') {
        return renameLinks(value, ids);
    }
    if (Array.isArray(value)) {
        return value.map(v => deepRenameLinks(v, ids));
    }
    if (isMapping(value)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [renameLinks(k, ids), deepRenameLinks(v, ids)]));
    }
    return value;
}

/** A record's data in format 2, without its metadata. */
export function upgradeRecordData(data, where, ids) {
    const out = renameKey(data, 'meta', 'fields', where);
    if (Array.isArray(out.sections)) {
        out.sections = out.sections.map((section, si) => (isMapping(section) && Array.isArray(section.blocks)
            ? { ...section, blocks: section.blocks.map((entry, bi) => renameKey(entry, 'meta', 'fields', `${where}, section ${si + 1}, entry ${bi + 1}`)) }
            : section));
    }
    if (isMapping(out.references)) {
        out.references = Object.fromEntries(Object.entries(out.references)
            .map(([key, copy]) => [key, renameKey(copy, 'meta', 'fields', `${where}, reference ${key}`)]));
    }
    if (isMapping(out.settings)) {
        out.settings = renameKey(out.settings, 'hiddenMeta', 'hiddenFields', `${where}, settings`);
    }
    return deepRenameLinks(out, ids);
}

/** Renames YAML keys line by line: `meta:` (at `minIndent` or deeper) and `hiddenMeta:`. */
function renameYamlKeys(source, minIndent = 0) {
    return source.split('\n').map(line => line
        .replace(/^(\s*(?:- )*)(["']?)hiddenMeta\2(\s*:)/, '$1$2hiddenFields$2$3')
        .replace(/^(\s*(?:- )*)(["']?)meta\2(\s*:)/, (match, lead, quote, colon) => (lead.length >= minIndent
            ? `${lead}${quote}fields${quote}${colon}`
            : match)))
        .join('\n');
}

/** The edited text when it parses to `expected`, else `expected` written out, with a note. */
function checkedYaml(edited, expected, parse = parseYaml) {
    try {
        if (sameData(parse(edited), expected)) {
            return { text: edited };
        }
    } catch {
        // Falls through to writing it out whole.
    }
    return { text: dumpYaml(expected), note: REWRITTEN_WHOLE };
}

/** `source` with `metadata.created` added; null when `metadata` is written in a way that cannot be added to as text. */
function withCreated(source, created, metadata) {
    const line = `created: ${JSON.stringify(created)}`;
    if (metadata === undefined || metadata === null) {
        return spliceTopLevelKey(source, 'metadata', ['metadata:', `  ${line}`]);
    }
    return appendToTopLevelKey(source, 'metadata', [line]);
}

/** The earlier of a file's birth and modification times; birth times are missing on some systems and wrong on copies. */
async function createdTime(file) {
    const { birthtimeMs, mtimeMs } = await fsp.stat(file);
    const times = [birthtimeMs, mtimeMs].filter(t => t > 0);
    return new Date(Math.min(...times)).toISOString();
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

async function planRecords(root, source) {
    const changes = [];
    const dataDir = path.join(root, 'data');
    const collections = (await listDir(dataDir)).filter(e => e.isDirectory() && !e.name.startsWith('.'));
    const filesOf = new Map();
    for (const collection of collections.map(e => e.name).sort()) {
        filesOf.set(collection, (await listDir(path.join(dataDir, collection)))
            .filter(e => e.isFile() && e.name.endsWith(OLD_EXT) && !e.name.startsWith('.'))
            .map(e => e.name)
            .sort());
    }
    const ids = new Set([...filesOf.values()].flat().map(file => file.slice(0, -OLD_EXT.length)));
    for (const [collection, files] of filesOf) {
        for (const file of files) {
            const from = `data/${collection}/${file}`;
            const to = `data/${collection}/${file.slice(0, -OLD_EXT.length)}${NEW_EXT}`;
            const before = await fsp.readFile(path.join(root, from), 'utf8');
            const created = await createdTime(path.join(source, from));
            changes.push({ op: 'move', from, to }, { op: 'write', path: to, before, ...upgradeRecordText(before, from, created, ids) });
        }
    }
    return changes;
}

/** A record's text in format 2; `ids` are the database's records, the links to which are renamed. */
export function upgradeRecordText(text, where, created, ids) {
    let parts;
    let data;
    try {
        parts = splitFrontmatter(text);
        data = parseYaml(parts.yaml);
    } catch (e) {
        const edited = renameLinks(renameYamlKeys(text), ids);
        return { text: edited, note: `its frontmatter cannot be read (${e.message}): only links and keys were renamed; check it` };
    }
    if (data.metadata !== undefined && !isMapping(data.metadata)) {
        throw new Error(`${where}: "metadata" is now kept by the app; rename this key, then upgrade`);
    }
    const { metadata, ...rest } = data;
    const expected = upgradeRecordData(rest, where, ids);
    let edited = renameLinks(renameYamlKeys(parts.yaml), ids);
    if (metadata?.created === undefined) {
        expected.metadata = { ...metadata, created };
        edited = withCreated(edited, created, metadata) ?? '';
    } else {
        expected.metadata = metadata;
    }
    const { text: yaml, note } = checkedYaml(edited, expected);
    const hasFrontmatter = /^\uFEFF?---[ \t]*\r?\n/.test(text);
    const body = renameLinks(parts.body, ids);
    const upgraded = hasFrontmatter || yaml.trim() ? `---\n${yaml.replace(/\s+$/, '')}\n---\n${body}` : body;
    return note ? { text: upgraded, note } : { text: upgraded };
}

async function walkFiles(dir, relative = '') {
    const files = [];
    for (const entry of await listDir(path.join(dir, relative))) {
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            files.push(...await walkFiles(dir, rel));
        } else if (entry.isFile()) {
            files.push(rel);
        }
    }
    return files.sort();
}

/** Where a file under the old `meta/` ends up. */
function definitionsPath(rel) {
    return `definitions/${rel.replace(/^types\//, 'blocks/')}`;
}

async function planDefinitions(root) {
    const metaDir = path.join(root, 'meta');
    if (!fs.existsSync(metaDir)) {
        return [];
    }
    const changes = [{ op: 'move', from: 'meta', to: 'definitions' }];
    if (fs.existsSync(path.join(metaDir, 'types'))) {
        changes.push({ op: 'move', from: 'definitions/types', to: 'definitions/blocks' });
    }
    for (const rel of await walkFiles(metaDir)) {
        const before = await fsp.readFile(path.join(metaDir, rel), 'utf8');
        const upgraded = upgradeDefinitionFile(rel, before);
        if (upgraded && upgraded.text !== before) {
            changes.push({ op: 'write', path: definitionsPath(rel), before, ...upgraded });
        }
    }
    return changes;
}

/** A file of `meta/` in format 2, or null when this step leaves its kind alone. */
export function upgradeDefinitionFile(rel, text) {
    if (rel.endsWith('.njk')) {
        return {
            text: text
                .replace(/\bblock\.meta\b/g, 'block.fields')
                .replace(/\bblock\[(["'])meta\1\]/g, 'block[$1fields$1]')
                .replace(/\bhiddenMeta\b/g, 'hiddenFields'),
        };
    }
    if (/^types\/[^/]+\/schema\.json$/.test(rel)) {
        return upgradeSchema(text, rel);
    }
    if (/^types\/[^/]+\/type\.yml$/.test(rel)) {
        const info = parseYaml(text);
        const expected = isMapping(info.skeleton) ? { ...info, skeleton: renameKey(info.skeleton, 'meta', 'fields', `meta/${rel}`) } : info;
        return checkedYaml(renameYamlKeys(text, 1), expected);
    }
    if (/^themes\/[^/]+\/theme\.yml$/.test(rel)) {
        const info = parseYaml(text);
        return info.pageType === undefined ? { text: spliceTopLevelKey(text, 'pageType', ['pageType: cv']) } : null;
    }
    return null;
}

function upgradeSchema(text, rel) {
    const schema = JSON.parse(text);
    if (!isMapping(schema)) {
        return null;
    }
    const expected = { ...schema };
    if (isMapping(schema.properties)) {
        expected.properties = renameKey(schema.properties, 'meta', 'fields', `meta/${rel}`);
    }
    if (Array.isArray(schema.required)) {
        expected.required = schema.required.map(key => (key === 'meta' ? 'fields' : key));
    }
    const edited = text.replace(/"meta"(\s*[:,\]])/g, '"fields"$1');
    try {
        if (sameData(JSON.parse(edited), expected)) {
            return { text: edited };
        }
    } catch {
        // Falls through to writing it out whole.
    }
    const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
    return { text: `${JSON.stringify(expected, null, indent)}\n`, note: REWRITTEN_WHOLE };
}
