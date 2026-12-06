const pathlib = require('path');
const base = require('./base');
const util = require('./util');
const { DVHelper: dh } = require('./dvAdaptor');
// bundled, as the `obsidian` module cannot be required from dataview scripts
const jsyaml = require('../vendor/js-yaml/js-yaml');

const BLOCK_KEYS = ['use', 'type', 'meta', 'content', 'raw'];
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
    return data;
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

function resolveBlock(spec, blockFactory, originFile, where) {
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
        try {
            block = blockFactory.fromLink(util.parseWikiLink(spec.use), originFile).toDataBlock();
        } catch (error) {
            throw new Error(`${where}.use: ${error.message}`);
        }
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

function resolveSection(spec, blockFactory, originFile, where) {
    if (!isPlainObject(spec)) {
        throw new Error(`${where}: expected a mapping with \`title\` and \`blocks\``);
    }
    const options = spec.options ?? {};
    let blocks = (spec.blocks ?? []).map(
        (b, i) => resolveBlock(b, blockFactory, originFile, `${where}.blocks[${i}]`)
    );
    if (options.sort) {
        blocks = base.MdSection.sortFn(blocks);
    }
    return new base.Section(spec.title || null, blocks, options);
}

class YamlPageSpec extends base.PageSpec {

    static fromData(data, blockFactory, originFile = undefined) {
        return new this(data.sections.map(
            (s, i) => resolveSection(s, blockFactory, originFile, `sections[${i}]`)
        ));
    }

    static async fromRawLink(rawLink, blockFactory) {
        const {page, text} = await loadPage(rawLink);
        try {
            return this.fromData(parseCV(text), blockFactory, page.file.path);
        } catch (error) {
            error.message = `${page.file.path}: ${error.message}`;
            throw error;
        }
    }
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

function serializeBlock(mdBlock, expand) {
    const block = mdBlock.toDataBlock();
    if (!expand) {
        return {use: `[[${pathlib.parse(block.source.path).name}]]`};
    }
    const out = {type: block.type};
    const meta = serializeValue(block.meta);
    if (Object.keys(meta).length > 0) {
        out.meta = meta;
    }
    if (block.content.length > 0) {
        out.content = serializeContent(block.content);
    }
    return out;
}

function toYamlData(pageSpec, {expand = false} = {}) {
    return {
        sections: pageSpec.data.map(section => {
            const out = {
                title: section.title ?? null,
                blocks: section.blocks.map(b => serializeBlock(b, expand)),
            };
            if (section.options && Object.keys(section.options).length > 0) {
                out.options = section.options;
            }
            return out;
        })
    };
}

async function exportYaml(rawLink, {expand = false, blockFactory = new AnyMdBlockFactory()} = {}) {
    // blocks keep the order they render in, as Markdown sections sort them by date
    const pageSpec = await base.MdPageSpec.fromRawLink(rawLink, blockFactory);
    return jsyaml.dump(toYamlData(pageSpec, {expand}), {lineWidth: -1});
}

function renderExport(text, targetPath = null) {
    const dv = dh.dv;
    if (targetPath) {
        const button = dv.el('button', `Save to ${targetPath}`);
        button.onclick = async () => {
            const existing = app.vault.getAbstractFileByPath(targetPath);
            if (existing) {
                if (!window.confirm(`${targetPath} already exists. Overwrite it?`)) {
                    return;
                }
                await app.vault.modify(existing, text);
            } else {
                await app.vault.create(targetPath, text);
            }
            new Notice(`IterateCV: Saved ${targetPath}`);
        };
    }
    dv.paragraph('```yaml\n' + text + '\n```');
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
    renderExport,
}
