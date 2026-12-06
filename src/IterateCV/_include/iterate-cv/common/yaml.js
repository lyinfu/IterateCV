const pathlib = require('path');
const base = require('./base');
const util = require('./util');
const { DVHelper: dh } = require('./dvAdaptor');
// bundled, as the `obsidian` module cannot be required from dataview scripts
const jsyaml = require('../vendor/js-yaml/js-yaml');

const TOP_KEYS = ['sections', 'references', 'settings'];
const SETTING_KEYS = ['hiddenMeta', 'hiddenTypes'];
const BLOCK_KEYS = ['use', 'type', 'meta', 'content', 'raw'];
const REFERENCE_KEYS = ['type', 'meta', 'content'];
const DATE_PATTERN = /^\d{4}-\d{2}(-\d{2})?(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const WIKILINK_PATTERN = /^!?\[\[[^\]]+\]\]$/;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

function stripFrontmatter(text) {
    return text.replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, '');
}

function isYamlCV(text) {
    // a YAML CV is a note whose body starts with the `sections` key
    const firstLine = stripFrontmatter(text).split(/\r?\n/).find(l => l.trim() !== '');
    return /^sections\s*:/.test(firstLine ?? '');
}

function parseCV(text) {
    const data = jsyaml.load(stripFrontmatter(text));
    if (!isPlainObject(data) || !Array.isArray(data.sections)) {
        throw new Error('A YAML CV needs a top-level `sections` list');
    }
    const unknown = Object.keys(data).filter(k => !TOP_KEYS.includes(k));
    if (unknown.length > 0) {
        const hint = unknown.some(k => SETTING_KEYS.includes(k)) ? ' (move hiddenMeta/hiddenTypes under `settings`)' : '';
        throw new Error(`unknown top-level keys ${unknown.join(', ')}${hint}`);
    }
    data.settings = parseSettings(data.settings);
    if (data.references != null && !isPlainObject(data.references)) {
        throw new Error('`references` must be a mapping of "[[element]]" to its block');
    }
    return data;
}

function isNameList(value) {
    return Array.isArray(value) && value.every(v => typeof v === 'string');
}

function parseSettings(settings) {
    // porting settings recorded in the CV, so refreshing references follows them
    if (settings == null) {
        return {hiddenMeta: [], hiddenTypes: []};
    }
    if (!isPlainObject(settings)) {
        throw new Error('`settings` must be a mapping');
    }
    const unknown = Object.keys(settings).filter(k => !SETTING_KEYS.includes(k));
    if (unknown.length > 0) {
        throw new Error(`settings: unknown keys ${unknown.join(', ')}`);
    }
    const {hiddenMeta = [], hiddenTypes = []} = settings;
    if (hiddenMeta != null && !isNameList(hiddenMeta)) {
        throw new Error('settings.hiddenMeta must be a list of field names, e.g. `Mobile` or `PRFEN.Email`');
    }
    if (hiddenTypes != null && !isNameList(hiddenTypes)) {
        throw new Error('settings.hiddenTypes must be a list of block types, e.g. `PRFEN`');
    }
    return {hiddenMeta: hiddenMeta ?? [], hiddenTypes: hiddenTypes ?? []};
}

async function loadPage(rawLink) {
    const dv = dh.dv;
    const page = dv.page(dv.parse(rawLink));
    if (!page) {
        throw new Error(`Cannot resolve link: ${rawLink}`);
    }
    return {page, text: await dv.io.load(page.file.path)};
}

// YAML -> data blocks

function normalizeMetaValue(value) {
    const dv = dh.dv;
    if (value instanceof Date) {
        // YAML parsers read unquoted dates as UTC midnight; keep the calendar date like dataview does
        return dv.luxon.DateTime.fromObject({
            year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate()
        });
    }
    if (typeof value === 'string') {
        if (DATE_PATTERN.test(value)) {
            return dv.luxon.DateTime.fromISO(value);
        }
        if (WIKILINK_PATTERN.test(value)) {
            return dv.parse(value);
        }
        return value;
    }
    if (Array.isArray(value)) {
        return value.map(normalizeMetaValue);
    }
    if (isPlainObject(value)) {
        return normalizeMeta(value);
    }
    return value;
}

function normalizeMeta(meta, where = 'meta') {
    if (meta == null) {
        return {};
    }
    if (!isPlainObject(meta)) {
        throw new Error(`${where}: expected a mapping of fields`);
    }
    return Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, normalizeMetaValue(v)]));
}

function toText(value, where) {
    if (value instanceof Date) {
        return value.toISOString().slice(0, 10);
    }
    if (value === null || typeof value === 'object') {
        throw new Error(`${where}: expected text, got ${JSON.stringify(value)}`);
    }
    return String(value);
}

function normalizeContent(content, where = 'content') {
    // items are either text, or a single-key mapping of a heading to its list of texts
    if (content == null) {
        return [];
    }
    if (!Array.isArray(content)) {
        content = [content];
    }
    const items = [];
    content.forEach((entry, i) => {
        const at = `${where}[${i}]`;
        if (isPlainObject(entry)) {
            const keys = Object.keys(entry);
            if (keys.length !== 1 || !Array.isArray(entry[keys[0]])) {
                throw new Error(
                    `${at}: expected text, or one heading with a list of items. ` +
                    `If this item contains ": ", wrap it in quotes.`
                );
            }
            const heading = keys[0];
            entry[heading].forEach((text, j) => items.push({heading, text: toText(text, `${at}.${heading}[${j}]`)}));
        } else {
            items.push({heading: null, text: toText(entry, at)});
        }
    });
    return items.filter(i => !util.isHidden(i.heading));
}

function hiddenMetaFilter(hiddenMeta = []) {
    // entries are a field name for every type (`Mobile`) or one type's field (`PRFEN.Mobile`)
    const hidden = new Set(hiddenMeta);
    return (type, key) => hidden.has(key) || hidden.has(`${type}.${key}`);
}

function nameList(value) {
    // accepts a list, a single name or nothing, as frontmatter may hold any of them
    if (value == null || value === '') {
        return [];
    }
    return (Array.isArray(value) ? value : [value]).map(String);
}

function referenceBlock(name, spec) {
    // a copy of an element as it is in its note, without any section overrides
    const where = `references["[[${name}]]"]`;
    if (!isPlainObject(spec) || spec.type == null) {
        throw new Error(`${where}: expected a mapping with \`type\`, \`meta\` and \`content\``);
    }
    const unknown = Object.keys(spec).filter(k => !REFERENCE_KEYS.includes(k));
    if (unknown.length > 0) {
        throw new Error(`${where}: unknown keys ${unknown.join(', ')}`);
    }
    return new base.DataBlock({
        id: util.parseBlockId(name),
        type: String(spec.type),
        meta: normalizeMeta(spec.meta, `${where}.meta`),
        content: normalizeContent(spec.content, `${where}.content`),
    });
}

function stableStringify(value) {
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    if (isPlainObject(value)) {
        return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function sameBlockData(a, b, isHidden) {
    return stableStringify(serializeBlockData(a, isHidden)) === stableStringify(serializeBlockData(b, isHidden));
}

class ResolveContext {
    constructor(blockFactory, originFile, references = {}, hiddenMeta = []) {
        this.blockFactory = blockFactory;
        this.originFile = originFile;
        // references leave hidden fields out, so they are not compared
        this.isHidden = hiddenMetaFilter(hiddenMeta);
        this.warnings = [];
        this.references = new Map(
            Object.entries(references ?? {}).map(([key, spec]) => [util.parseWikiLink(key), spec])
        );
        this.usedReferences = new Set();
    }

    resolveUse(link, where) {
        // the linked note wins; its reference copy is a fallback and an out-of-date check
        const name = util.parseWikiLink(link);
        const refSpec = this.references.get(name);
        const reference = refSpec === undefined ? null : referenceBlock(name, refSpec);
        if (reference) {
            this.usedReferences.add(name);
        }
        let block;
        try {
            block = this.blockFactory.fromLink(name, this.originFile).toDataBlock();
        } catch (error) {
            if (!reference) {
                throw new Error(`${where}.use: ${error.message}`);
            }
            this.warnings.push(`${where}.use: ${error.message}; using its copy in references`);
            return reference;
        }
        if (reference && !sameBlockData(block, reference, this.isHidden)) {
            this.warnings.push(`references["[[${name}]]"] is out of date with its note`);
        }
        return block;
    }

    unusedReferences() {
        return [...this.references.keys()].filter(name => !this.usedReferences.has(name));
    }
}

function resolveBlock(spec, ctx, where) {
    if (!isPlainObject(spec)) {
        throw new Error(`${where}: expected a mapping with \`use\`, \`type\` or \`raw\``);
    }
    const unknown = Object.keys(spec).filter(k => !BLOCK_KEYS.includes(k));
    if (unknown.length > 0) {
        throw new Error(`${where}: unknown keys ${unknown.join(', ')}`);
    }

    if ('raw' in spec) {
        if (Object.keys(spec).length > 1) {
            throw new Error(`${where}: \`raw\` cannot be combined with other keys`);
        }
        return new base.DataBlock({
            type: base.RAW_TYPE,
            content: [{heading: null, text: toText(spec.raw ?? '', `${where}.raw`)}],
        });
    }

    let block;
    if (spec.use != null) {
        block = ctx.resolveUse(spec.use, where);
        if (spec.type != null && String(spec.type) !== block.type) {
            throw new Error(`${where}: type ${spec.type} does not match ${block.type} of ${spec.use}`);
        }
    } else if (spec.type != null) {
        block = new base.DataBlock({type: String(spec.type)});
    } else {
        throw new Error(`${where}: a block needs \`use\`, \`type\` or \`raw\``);
    }

    // meta is merged field by field; content, when given, replaces the original
    return new base.DataBlock({
        ...block.data,
        meta: {...block.meta, ...normalizeMeta(spec.meta, `${where}.meta`)},
        content: 'content' in spec ? normalizeContent(spec.content, `${where}.content`) : block.content,
    });
}

function resolveSection(spec, ctx, where) {
    if (!isPlainObject(spec)) {
        throw new Error(`${where}: expected a mapping with \`title\` and \`blocks\``);
    }
    const options = spec.options ?? {};
    let blocks = (spec.blocks ?? []).map(
        (b, i) => resolveBlock(b, ctx, `${where}.blocks[${i}]`)
    );
    if (options.sort) {
        blocks = base.MdSection.sortFn(blocks);
    }
    return new base.Section(spec.title || null, blocks, options);
}

class YamlPageSpec extends base.PageSpec {

    constructor(data, warnings = []) {
        super(data);
        this.warnings = warnings;
    }

    static fromData(data, blockFactory, originFile = undefined) {
        const ctx = new ResolveContext(blockFactory, originFile, data.references, data.settings?.hiddenMeta);
        const sections = data.sections.map(
            (s, i) => resolveSection(s, ctx, `sections[${i}]`)
        );
        for (const name of ctx.unusedReferences()) {
            ctx.warnings.push(`references["[[${name}]]"] is not used by any section`);
        }
        return new this(sections, ctx.warnings);
    }

    static async fromRawLink(rawLink, blockFactory) {
        const {page, text} = await loadPage(rawLink);
        let spec;
        try {
            spec = this.fromData(parseCV(text), blockFactory, page.file.path);
        } catch (error) {
            error.message = `${page.file.path}: ${error.message}`;
            throw error;
        }
        reportWarnings(page.file.path, spec.warnings);
        return spec;
    }
}

function reportWarnings(filePath, warnings) {
    if (warnings.length === 0) {
        return;
    }
    for (const w of warnings) {
        console.warn(`IterateCV: ${filePath}: ${w}`);
    }
    new Notice(`IterateCV: ${warnings.length} warning(s) in ${filePath}:\n${warnings.join('\n')}`);
}

// Markdown CV -> YAML

class AnyMdBlockFactory extends base.BlockFactory {
    // porting only needs the data, so every type is accepted without a template
    fromPage(page) {
        return base.MdBlock.fromPage(page);
    }
}

function serializeValue(value) {
    const dv = dh.dv;
    if (value == null) {
        return null;
    }
    if (dv.value.isDate(value)) {
        const isMidnight = value.hour === 0 && value.minute === 0 && value.second === 0 && value.millisecond === 0;
        return isMidnight ? value.toFormat('yyyy-MM-dd') : value.toISO();
    }
    if (dv.value.isLink(value)) {
        return value.markdown();
    }
    if (dv.value.isDuration(value)) {
        return value.toISO();
    }
    if (dv.value.isArray(value)) {
        return Array.from(value, serializeValue);
    }
    if (dv.value.isObject(value)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serializeValue(v)]));
    }
    return value;
}

function serializeContent(content) {
    const out = [];
    let group = null;
    for (const {heading, text} of content) {
        if (heading == null) {
            group = null;
            out.push(text);
        } else if (group?.heading === heading) {
            group.items.push(text);
        } else {
            group = {heading, items: [text]};
            out.push({[heading]: group.items});
        }
    }
    return out;
}

function serializeBlockData(block, isHidden = () => false) {
    const out = {type: block.type};
    const meta = serializeValue(Object.fromEntries(
        Object.entries(block.meta).filter(([k]) => !isHidden(block.type, k))
    ));
    if (Object.keys(meta).length > 0) {
        out.meta = meta;
    }
    if (block.content.length > 0) {
        out.content = serializeContent(block.content);
    }
    return out;
}

function blockName(block) {
    return pathlib.parse(block.source.path).name;
}

function referencesOf(blocks, isHidden) {
    // keyed by wikilink, so Obsidian updates the keys when an element is renamed
    const references = {};
    for (const block of blocks) {
        references[`[[${blockName(block)}]]`] = serializeBlockData(block, isHidden);
    }
    return references;
}

function toYamlData(pageSpec, {expand = false, references = false, hiddenMeta = [], hiddenTypes = []} = {}) {
    // blocks of hidden types are kept as `use` links and get no copy in references
    hiddenTypes = nameList(hiddenTypes);
    hiddenMeta = nameList(hiddenMeta);
    const isHidden = hiddenMetaFilter(hiddenMeta);
    const blocks = pageSpec.data.map(section => section.blocks.map(b => b.toDataBlock()));
    const data = {
        sections: pageSpec.data.map((section, i) => {
            const out = {
                title: section.title ?? null,
                blocks: blocks[i].map(b => expand && !hiddenTypes.includes(b.type)
                    ? serializeBlockData(b, isHidden)
                    : {use: `[[${blockName(b)}]]`}),
            };
            if (section.options && Object.keys(section.options).length > 0) {
                out.options = section.options;
            }
            return out;
        })
    };
    // recorded so that refreshing references keeps leaving these out
    const settings = {};
    if (hiddenMeta.length > 0) {
        settings.hiddenMeta = hiddenMeta;
    }
    if (hiddenTypes.length > 0) {
        settings.hiddenTypes = hiddenTypes;
    }
    if (Object.keys(settings).length > 0) {
        data.settings = settings;
    }
    // references go last, after everything they depend on
    if (references && !expand) {
        data.references = referencesOf(blocks.flat().filter(b => !hiddenTypes.includes(b.type)), isHidden);
    }
    return data;
}

function dumpYaml(data) {
    return jsyaml.dump(data, {lineWidth: -1});
}

async function exportYaml(rawLink, {expand = false, references = false, hiddenMeta = [], hiddenTypes = [], blockFactory = new AnyMdBlockFactory()} = {}) {
    // blocks keep the order they render in, as Markdown sections sort them by date
    const pageSpec = await base.MdPageSpec.fromRawLink(rawLink, blockFactory);
    return dumpYaml(toYamlData(pageSpec, {expand, references, hiddenMeta, hiddenTypes}));
}

function collectUses(sections) {
    const names = [];
    for (const section of sections) {
        for (const block of section?.blocks ?? []) {
            if (isPlainObject(block) && block.use != null) {
                const name = util.parseWikiLink(block.use);
                if (!names.includes(name)) {
                    names.push(name);
                }
            }
        }
    }
    return names;
}

function replaceReferencesText(text, referencesYaml) {
    // rewrite only the top-level `references` block, keeping the rest of the note as written
    const lines = text.split('\n');
    const start = lines.findIndex(l => /^references\s*:/.test(l));
    if (start === -1) {
        return text.replace(/\n*$/, '\n') + referencesYaml;
    }
    let end = start + 1;
    while (end < lines.length && !/^[^\s#]/.test(lines[end])) {
        end++;
    }
    const after = lines.slice(end).join('\n');
    return [...lines.slice(0, start), referencesYaml.replace(/\n$/, ''), ...(after ? [after] : [''])].join('\n');
}

async function refreshReferences(rawLink, {blockFactory = new AnyMdBlockFactory()} = {}) {
    const {page, text} = await loadPage(rawLink);
    const data = parseCV(text);
    const ctx = new ResolveContext(blockFactory, page.file.path, data.references, data.settings.hiddenMeta);
    const hiddenTypes = data.settings.hiddenTypes;
    const references = {};
    const warnings = [];
    const hiddenNames = [];
    for (const name of collectUses(data.sections)) {
        let block;
        try {
            block = blockFactory.fromLink(name, page.file.path).toDataBlock();
        } catch (error) {
            if (!ctx.references.has(name)) {
                throw error;
            }
            const copy = ctx.references.get(name);
            if (!hiddenTypes.includes(String(copy?.type))) {
                // keep the old copy when its note is gone
                warnings.push(`${error.message}; keeping its copy in references`);
                references[`[[${name}]]`] = copy;
                continue;
            }
            block = new base.DataBlock({type: String(copy.type)});
        }
        if (hiddenTypes.includes(block.type)) {
            hiddenNames.push(name);
        } else {
            references[`[[${name}]]`] = serializeBlockData(block, ctx.isHidden);
        }
    }
    const dropped = [...ctx.references.keys()].filter(name => !(`[[${name}]]` in references));
    for (const name of dropped) {
        const reason = hiddenNames.includes(name) ? 'its type is hidden' : 'no section uses it';
        warnings.push(`removed references["[[${name}]]"] as ${reason}`);
    }
    return {
        file: page.file.path,
        text: replaceReferencesText(text, dumpYaml({references})),
        warnings,
    };
}

function saveButton(label, targetPath, getText, {confirmOverwrite = true} = {}) {
    const button = dh.dv.el('button', label);
    button.onclick = async () => {
        const text = await getText();
        const existing = app.vault.getAbstractFileByPath(targetPath);
        if (existing) {
            if (confirmOverwrite && !window.confirm(`${targetPath} already exists. Overwrite it?`)) {
                return;
            }
            await app.vault.modify(existing, text);
        } else {
            await app.vault.create(targetPath, text);
        }
        new Notice(`IterateCV: Saved ${targetPath}`);
    };
    return button;
}

function renderExport(text, targetPath = null) {
    if (targetPath) {
        saveButton(`Save to ${targetPath}`, targetPath, () => text);
    }
    dh.dv.paragraph('```yaml\n' + text + '\n```');
}

async function renderRefresh(rawLink, options = {}) {
    const {file, text, warnings} = await refreshReferences(rawLink, options);
    // recomputed on click, so edits made after this preview are not lost
    saveButton(`Update references in ${file}`, file, async () => (await refreshReferences(rawLink, options)).text,
        {confirmOverwrite: false});
    for (const w of warnings) {
        dh.dv.paragraph(`⚠️ ${w}`);
    }
    dh.dv.paragraph('```yaml\n' + text + '\n```');
}

module.exports = {
    isYamlCV,
    parseCV,
    loadPage,
    normalizeMeta,
    normalizeContent,
    YamlPageSpec,
    toYamlData,
    exportYaml,
    refreshReferences,
    renderExport,
    renderRefresh,
}
