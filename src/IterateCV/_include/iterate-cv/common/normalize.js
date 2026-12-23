// turns `meta` and `content` written in YAML into the data of a DataBlock
const util = require('./util');
const { DVHelper: dh } = require('./dvAdaptor');

const DATE_PATTERN = /^\d{4}-\d{2}(-\d{2})?(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const WIKILINK_PATTERN = /^!?\[\[[^\]]+\]\]$/;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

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

module.exports = {
    isPlainObject,
    normalizeMeta,
    normalizeContent,
    toText,
}
