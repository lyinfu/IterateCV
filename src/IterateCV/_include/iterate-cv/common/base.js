const { DVHelper: dh } = require('../common/dvAdaptor');
const util = require('../common/util');
const { isPlainObject, normalizeMeta, normalizeContent } = require('./normalize');

// block type of `raw` blocks, whose content is rendered as Markdown as is
const RAW_TYPE = '@raw';

// an element note is written wrongly, as opposed to missing
class ElementError extends Error {}

// v2 records are named `<id>.icv.md`; `<id>.yml.md` is the name before v2's format 2
const V2_NAME_SUFFIXES = ['.icv', '.yml'];

function hasV2Name(page) {
    return V2_NAME_SUFFIXES.some(suffix => page.file.name.endsWith(suffix));
}

function v2Fields(frontmatter) {
    // `meta` is the name before v2's format 2
    return frontmatter.fields ?? frontmatter.meta;
}

function isV2Note(page) {
    // v2 keeps a block in frontmatter as `type`, `use`, `fields` and `content`, in notes named `<id>.icv.md`;
    // in v1 notes every frontmatter key is a field
    const fm = page.file.frontmatter ?? {};
    return hasV2Name(page) || isPlainObject(v2Fields(fm)) || Array.isArray(fm.content);
}

function usedPage(page) {
    // the page an element's own `use` points to, or null when it has none
    const use = isV2Note(page) ? page.file.frontmatter?.use : util.pageFields(page).use;
    if (use == null) {
        return null;
    }
    const dv = dh.dv;
    const link = typeof use === 'string' ? dv.parse(use) : use;
    if (!dv.value.isLink(link)) {
        throw new ElementError(`${page.file.name}: \`use\` must be a quoted wikilink, e.g. "[[EMPEN1 Speedwagon]]"`);
    }
    const target = dv.page(link.path);
    if (!target) {
        throw new Error(`${page.file.name} uses ${link.path}, which cannot be found`);
    }
    return target;
}

function checkCircle(page, seen) {
    if (seen.includes(page.file.path)) {
        throw new ElementError(`\`use\` goes in a circle: ${[...seen, page.file.path].join(' -> ')}`);
    }
}

function pageType(page, seen = []) {
    // v2 notes write their type or inherit it; otherwise it comes from the file name
    if (isV2Note(page)) {
        const type = page.file.frontmatter?.type;
        if (type != null) {
            return String(type);
        }
        if (hasV2Name(page)) {
            // a v2 id says nothing about the type
            checkCircle(page, seen);
            const target = usedPage(page);
            return target ? pageType(target, [...seen, page.file.path]) : null;
        }
    }
    return util.parseBlockType(util.parseBlockId(page.file.name));
}

class Block {
    constructor(data) {
        this.data = data;
    }

    get id() {
        throw new Error("Not implemented");
    }

    get type() {
        throw new Error("Not implemented");
    }

    get meta() {
        throw new Error("Not implemented");
    }

    get content() {
        throw new Error("Not implemented");
    }

    toDataBlock() {
        throw new Error("Not implemented");
    }

}

class DataBlock extends Block {
    // plain data shared by Markdown and YAML CVs
    // content items are `{heading, text}`; heading is null when the item is not under a heading
    constructor({id = null, type, meta = {}, content = [], source = null}) {
        super({id, type, meta, content, source});
    }

    get id() {
        return this.data.id;
    }

    get type() {
        return this.data.type;
    }

    get meta() {
        return this.data.meta;
    }

    get content() {
        return this.data.content;
    }

    // dataview link to the file the block came from, if any
    get source() {
        return this.data.source;
    }

    toDataBlock() {
        return this;
    }
}

class MdBlock extends Block {
    static type = null;

    get id() {
        return util.parseBlockId(this.data.file.name);
    }

    get type() {
        return this.constructor.type ?? pageType(this.data);
    }

    get meta() {
        return this.data;
    }

    get content() {
        var lists = this.data.file.lists.filter(util.isListVisible);
        return lists;
    }

    toDataBlock() {
        return this.resolveUse([]);
    }

    resolveUse(seen) {
        // an element can `use` another one: its own fields override the base's one by one,
        // and its own content, if any, replaces the base's as a whole
        const {path, name, link} = this.data.file;
        checkCircle(this.data, seen);
        const {meta, content} = isV2Note(this.data) ? this.readV2() : this.readV1();
        const own = {id: this.id, type: this.type, meta, content: content ?? [], source: link};
        const page = usedPage(this.data);
        if (!page) {
            return new DataBlock(own);
        }
        const baseType = pageType(page);
        if (baseType && own.type && baseType !== own.type) {
            throw new ElementError(`${name}: type ${own.type} does not match ${baseType} of ${page.file.name} it uses`);
        }
        const base = this.constructor.fromPage(page).resolveUse([...seen, path]);
        return new DataBlock({
            ...own,
            type: own.type ?? base.type,
            meta: {...base.meta, ...meta},
            content: content ?? base.content,
        });
    }

    // the note's own data, before following `use`; content is null when it has none

    readV1() {
        const {use, ...meta} = util.pageFields(this.data);
        // only inline fields can be written as headings
        const frontmatterKeys = Object.keys(this.data.file.frontmatter ?? {});
        const isFieldHeading = util.fieldHeadingFilter(
            Object.keys(meta).filter(k => !frontmatterKeys.includes(k))
        );
        const content = Array.from(this.content, l => ({heading: util.listHeading(l, isFieldHeading), text: l.text}));
        return {meta, content: content.length > 0 ? content : null};
    }

    readV2() {
        // read from the raw frontmatter, as dataview would turn text that looks like a date into one
        const frontmatter = this.data.file.frontmatter ?? {};
        const {content} = frontmatter;
        try {
            return {meta: normalizeMeta(v2Fields(frontmatter), 'fields'), content: content == null ? null : normalizeContent(content)};
        } catch (error) {
            throw new ElementError(`${this.data.file.name}: ${error.message}`);
        }
    }

    static fromPage(page) {
        return new this(page);
    }
}

class BlockClassRegistry {
    constructor() {
        this.registry = new Map();
    }

    register(blockClass) {
        const type = blockClass.type;
        if (!type) {
            throw new Error(`${blockClass.name} missing static type`);
        }
        this.registry.set(type, blockClass);
    }

    get(type) {
        return this.registry.get(type);
    }

    resolveByPage(page, fallback = undefined) {
        const type = pageType(page);
        let blockClass = this.registry.get(type);
        if (!blockClass) {
            if (fallback) {
                console.warn(`No block class registered for type: ${type}, using fallback`);
                blockClass = fallback;
            } else {
                throw new Error(`No block class registered for type: ${type}, and no fallback provided`);
            }
        }
        return blockClass;
    }
}


class BlockFactory {
    constructor(blockClassRegistry, fallback = undefined) {
        this.blockClassRegistry = blockClassRegistry;
        this.fallback = fallback;
    }

    fromPage(page) {
        const blockCls = this.blockClassRegistry.resolveByPage(page, this.fallback);
        return blockCls.fromPage(page);
    }

    fromLink(link) {
        const page = dh.dv.page(link);
        if (!page) {
            throw new Error(`Cannot resolve link: ${link}`);
        }
        return this.fromPage(page);
    }

}

class BlockFormatter {
    static toFormat(block, options = {}) {
        throw new Error('Not implemented');
    }
}


class RawFormatter extends BlockFormatter {
    static toFormat(block, options = {}) {
        dh.dv.paragraph(block.content.map(i => i.text).join('\n'));
    }
}


class BlockFormatterRegistry {
    // keyed by block type, so data blocks from YAML CVs resolve the same formatters
    constructor() {
        this.registry = new Map();
    }

    register(blockCls, formatterCls) {
        this.registerType(blockCls.type, formatterCls);
    }

    registerType(type, formatterCls) {
        if (this.registry.has(type)) {
            console.warn(`Overwriting formatter for type: ${type}`);
        }
        this.registry.set(type, formatterCls);
    }

    get(blockCls) {
        return this.getByType(blockCls.type);
    }

    getByType(type) {
        const formatterClass = this.registry.get(type);
        if (!formatterClass) {
            throw new Error(`No formatter registered for block type: ${type}`);
        }
        return formatterClass;
    }

    getByBlock(block) {
        return this.getByType(block.type);
    }
}


class Section {
    constructor(title, blocks, options = {}) {
        this.title = title;
        this.blocks = blocks;
        this.options = options;
    }
}


function parseLinkGrouping(text, filterEmpty = true) {
    const lines = text.split("\n");

    const groups = [];
    let currentHeading = null;
    let currentLevel = null;

    for (const line of lines) {
        const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch) {
                currentLevel = headingMatch[1].length;
                currentHeading = headingMatch[2].trim();
                groups.push({
                    heading: currentHeading,
                    level: currentLevel,
                    links: []
            });
            continue;
        }

        if (!currentHeading) continue;

        const linkMatches = [...line.matchAll(/\[\[([^\]]+)\]\]/g)];
        if (linkMatches.length > 0) {
            const currentGroup = groups[groups.length - 1];
            for (const match of linkMatches) {
                currentGroup.links.push(match[1].trim());
            }
        }
    }

    if (filterEmpty) {
        return groups.filter(group => group.links.length > 0);
    }

    return groups;

}

class MdSection extends Section {

    static parser = parseLinkGrouping;

    static async fromRawLink(rawLink, blockFactory) {
        const dv = dh.dv;
        const p = dv.page(dv.parse(rawLink));
        const content = await dv.io.load(p.file.link);

        const groups = this.parser(content);
        let sections = [];
        for (const g of groups) {
            let sectionName = null;
            let options = {};
            if (g['heading'] !== null && g['heading'].startsWith('0x')) {
                sectionName = p[(g['heading'])];
                options = p[(g['heading'] + '.options')];
                options = options ? JSON.parse(options) : {};
            } else {
                sectionName = g['heading'];
            }
            const blocks = g['links'].map(l => blockFactory.fromLink(l));
            sections.push(new this(sectionName, blocks, options));
        }
        return sections;
    }
}

class PageSpec {

    constructor(data) {
        this.data = data;
    }
}

class MdPageSpec extends PageSpec {

    static async fromRawLink(rawLink, blockFactory, sectionCls = MdSection) {
        return new this(await sectionCls.fromRawLink(rawLink, blockFactory));
    }
}


function sortByDate(blocks) {
    return [...blocks].sort((a, b) => util.sortBlockDate(a.meta, b.meta));
}


class Template {
    static DEFAULT_SORTER = 'date';

    constructor() {
        this.blockRegistry = new BlockClassRegistry();
        this.blockFactory = new BlockFactory(this.blockRegistry);
        this.blockFormatterRegistry = new BlockFormatterRegistry();
        this.blockFormatterRegistry.registerType(RAW_TYPE, RawFormatter);
        this.sorters = new Map();
        this.registerSorter('date', sortByDate);
        this.register();
    }
    register() {}
    registerBlockFormatter(blockCls, formatterCls) {
        this.blockRegistry.register(blockCls);
        this.blockFormatterRegistry.register(blockCls, formatterCls);
    }
    registerSorter(name, sorterFn) {
        // a sorter takes data blocks and returns them in a new order
        this.sorters.set(name, sorterFn);
    }
    sortBlocks(blocks, section) {
        // sections sort with the default sorter unless `options.sort` is false or names another one
        const sort = section.options?.sort ?? true;
        if (sort === false) {
            return blocks;
        }
        const name = sort === true ? this.constructor.DEFAULT_SORTER : String(sort);
        const sorterFn = this.sorters.get(name);
        if (!sorterFn) {
            throw new Error(`No sorter registered for: ${name}`);
        }
        return sorterFn(blocks);
    }
}

module.exports = {
    RAW_TYPE,
    ElementError,
    Template,
    PageSpec,
    MdPageSpec,
    Section,
    MdSection,
    Block,
    MdBlock,
    DataBlock,
    BlockClassRegistry,
    BlockFactory,
    BlockFormatter,
    BlockFormatterRegistry,
}
