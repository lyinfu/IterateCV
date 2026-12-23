const pathlib = require('path');
const base = require('./base');
const util = require('./util');
const { DVHelper: dh } = require('./dvAdaptor');
// bundled, as the `obsidian` module cannot be required from dataview scripts
const jsyaml = require('../vendor/js-yaml/js-yaml');

const CV_TYPE = 'cv';
const SETTING_KEYS = ['hiddenMeta', 'hiddenTypes'];
const BLOCK_KEYS = ['use', 'type', 'meta', 'content', 'raw'];
const REFERENCE_KEYS = ['type', 'meta', 'content'];
const DATE_PATTERN = /^\d{4}-\d{2}(-\d{2})?(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const WIKILINK_PATTERN = /^!?\[\[[^\]]+\]\]$/;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/;
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

function isCVTypeLine(line) {
    // the first non-empty line of a YAML CV body, read as YAML: `type: cv`, `"type": 'cv'`, `type: cv # note`...
    if (!line || /^\s/.test(line)) {
        return false;
    }
    try {
        const data = jsyaml.load(line);
        return isPlainObject(data) && Object.keys(data).length === 1 && data.type === CV_TYPE;
    } catch (error) {
        return false;
    }
}

function warnUnknownKeys(obj, known, where, warnings) {
    const unknown = Object.keys(obj).filter(k => !known.includes(k));
    if (unknown.length > 0) {
        warnings.push(`${where}: ignoring unknown keys ${unknown.join(', ')}`);
    }
}

function splitNote(text) {
    // the frontmatter's inner text and where it is, and the body after it
    const m = FRONTMATTER_PATTERN.exec(text);
    if (!m) {
        return {frontmatter: null, fmStart: 0, fmEnd: 0, body: text, bodyStart: 0};
    }
    const fmStart = m[0].indexOf('\n') + 1;
    return {
        frontmatter: m[1],
        fmStart,
        fmEnd: fmStart + m[1].length,
        body: text.slice(m[0].length),
        bodyStart: m[0].length,
    };
}

function frontmatterIsCV(frontmatter) {
    if (frontmatter == null) {
        return false;
    }
    try {
        const data = jsyaml.load(frontmatter);
        return isPlainObject(data) && data.type === CV_TYPE;
    } catch (error) {
        return false;
    }
}

function locateCV(text) {
    // the YAML holding the CV: the body when it starts with `type: cv`, otherwise frontmatter with `type: cv`
    const note = splitNote(text);
    const firstLine = note.body.split(/\r?\n/).find(l => l.trim() !== '');
    if (isCVTypeLine(firstLine)) {
        return {
            yamlText: note.body,
            replace: yamlText => text.slice(0, note.bodyStart) + yamlText,
        };
    }
    if (frontmatterIsCV(note.frontmatter)) {
        return {
            yamlText: note.frontmatter,
            replace: yamlText => text.slice(0, note.fmStart) + yamlText.replace(/\r?\n$/, '') + text.slice(note.fmEnd),
        };
    }
    return null;
}

function isYamlCV(text) {
    return locateCV(text) !== null;
}

function parseCV(text, warnings = []) {
    const cv = locateCV(text);
    if (!cv) {
        throw new Error('not a YAML CV (needs `type: cv`)');
    }
    const data = jsyaml.load(cv.yamlText);
    if (!isPlainObject(data) || !Array.isArray(data.sections)) {
        throw new Error('A YAML CV needs a top-level `sections` list');
    }
    // other top-level keys are left alone, e.g. tags or aliases in frontmatter
    const misplaced = Object.keys(data).filter(k => SETTING_KEYS.includes(k));
    if (misplaced.length > 0) {
        warnings.push(`ignoring top-level ${misplaced.join(', ')}; move them under \`settings\``);
    }
    data.settings = parseSettings(data.settings, warnings);
    if (data.references != null && !isPlainObject(data.references)) {
        throw new Error('`references` must be a mapping of "[[element]]" to its block');
    }
    return data;
}

function isNameList(value) {
    return Array.isArray(value) && value.every(v => typeof v === 'string');
}

function parseSettings(settings, warnings = []) {
    // porting settings recorded in the CV, so refreshing references follows them
    if (settings == null) {
        return {hiddenMeta: [], hiddenTypes: []};
    }
    if (!isPlainObject(settings)) {
        throw new Error('`settings` must be a mapping');
    }
    warnUnknownKeys(settings, SETTING_KEYS, 'settings', warnings);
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

function referenceBlock(name, spec, warnings = []) {
    // a copy of an element as it is in its note, without any section overrides
    const where = `references["[[${name}]]"]`;
    if (!isPlainObject(spec) || spec.type == null) {
        throw new Error(`${where}: expected a mapping with \`type\`, \`meta\` and \`content\``);
    }
    warnUnknownKeys(spec, REFERENCE_KEYS, where, warnings);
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
    constructor(blockFactory, originFile, references = {}, hiddenMeta = [], warnings = []) {
        this.blockFactory = blockFactory;
        this.originFile = originFile;
        // references leave hidden fields out, so they are not compared
        this.isHidden = hiddenMetaFilter(hiddenMeta);
        this.warnings = warnings;
        this.references = new Map(
            Object.entries(references ?? {}).map(([key, spec]) => [util.parseWikiLink(key), spec])
        );
        this.usedReferences = new Set();
    }

    resolveUse(link, where) {
        // the linked note wins; its reference copy is a fallback and an out-of-date check
        const name = util.parseWikiLink(link);
        const refSpec = this.references.get(name);
        const reference = refSpec === undefined ? null : referenceBlock(name, refSpec, this.warnings);
        if (reference) {
            this.usedReferences.add(name);
        }
        let block;
        try {
            block = this.blockFactory.fromLink(name).toDataBlock();
        } catch (error) {
            // a copy stands in for a missing note, not for a note whose own `use` is wrong
            if (!reference || error instanceof base.UseError) {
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
    warnUnknownKeys(spec, BLOCK_KEYS, where, ctx.warnings);

    if ('raw' in spec) {
        if (Object.keys(spec).some(k => k !== 'raw' && BLOCK_KEYS.includes(k))) {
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
    const blocks = (spec.blocks ?? []).map(
        (b, i) => resolveBlock(b, ctx, `${where}.blocks[${i}]`)
    );
    return new base.Section(spec.title || null, blocks, spec.options ?? {});
}

class YamlPageSpec extends base.PageSpec {

    constructor(data, warnings = []) {
        super(data);
        this.warnings = warnings;
    }

    static fromData(data, blockFactory, originFile = undefined, warnings = []) {
        const ctx = new ResolveContext(blockFactory, originFile, data.references, data.settings?.hiddenMeta, warnings);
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
            const warnings = [];
            spec = this.fromData(parseCV(text, warnings), blockFactory, page.file.path, warnings);
        } catch (error) {
            error.message = `${page.file.path}: ${error.message}`;
            throw error;
        }
        reportWarnings(page.file.path, spec.warnings);
        return spec;
    }
}

function reportWarnings(filePath, warnings) {
    // a reference used by several blocks would otherwise warn once per use
    warnings = [...new Set(warnings)];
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
        // marks the note as a YAML CV; must stay the first key
        type: CV_TYPE,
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
    // blocks keep the order they are linked in; templates sort them when rendering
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
    const warnings = [];
    const data = parseCV(text, warnings);
    const ctx = new ResolveContext(blockFactory, page.file.path, data.references, data.settings.hiddenMeta);
    const hiddenTypes = data.settings.hiddenTypes;
    const references = {};
    const hiddenNames = [];
    for (const name of collectUses(data.sections)) {
        let block;
        try {
            block = blockFactory.fromLink(name, page.file.path).toDataBlock();
        } catch (error) {
            if (!ctx.references.has(name) || error instanceof base.UseError) {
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
    // only the CV's own YAML is rewritten: the body, or the frontmatter of a frontmatter CV
    const cv = locateCV(text);
    return {
        file: page.file.path,
        text: cv.replace(replaceReferencesText(cv.yamlText, dumpYaml({references}))),
        warnings: [...new Set(warnings)],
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
