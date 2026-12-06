const pathlib = require('path');
const { DVHelper: dh } = require('../common/dvAdaptor');


function mergeDicts(...dicts) {
    return Object.assign({}, ...dicts);
}

function parseBlockType(blockId) {
    const match = blockId.match(/([a-zA-Z]+)\d+/);
    return match ? match[1] : null;
}

function parseBlockId(title) {
    title = title || '';
    return title.split(' ')[0];
}

function isHidden(str) {
    // dot will be stripped by dataview; that's why to use dash instead
    return str?.startsWith('-') || false;
}

function isListVisible(list) {
    return !isHidden(list.link.subpath)
}

function listHeading(list, isFieldHeading = () => false) {
    // headings holding inline fields (e.g. `# FormalName:: ...`) are metadata, not content headings
    const subpath = list.link?.subpath;
    if (list.link?.type !== 'header' || subpath.includes('::') || isFieldHeading(subpath)) {
        return null;
    }
    return subpath;
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fieldHeadingFilter(fieldNames) {
    // dataview sanitises `# Key:: value` into a subpath like "Key value"
    if (fieldNames.length === 0) {
        return () => false;
    }
    const pattern = new RegExp(`^(${fieldNames.map(escapeRegExp).join('|')})(\\s|$)`);
    return heading => pattern.test(heading);
}

function canonicalKey(key) {
    // mirrors how dataview derives the lowercase alias of a field name
    return key.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '');
}

function pageFields(page) {
    // user-defined fields of a dataview page, without `file` and the lowercase aliases dataview adds
    const keys = Object.keys(page).filter(k => k !== 'file');
    const aliases = new Set(keys.map(canonicalKey).filter((c, i) => c !== keys[i]));
    const fields = {};
    for (const k of keys) {
        if (!aliases.has(k)) {
            fields[k] = page[k];
        }
    }
    return fields;
}

function parseWikiLink(text) {
    // "[[EMPEN1 Speedwagon 1|alias]]" -> "EMPEN1 Speedwagon 1"
    const match = String(text).trim().match(/^\[\[([^\]|#]+)[^\]]*\]\]$/);
    return match ? match[1].trim() : String(text).trim();
}

function getFileLinkName(link) {
    const dv = dh.dv;
    if (dv.value.isLink(link)) {
        if (link.type !== 'file') {
            throw new Error(`${link} is not a file link`);
        }
        if (link.display) {
            return link.display;
        } else {
            return pathlib.parse(link.path).name;
        }
    } else if (typeof link === 'string'){
        return getFileLinkName(dv.parse(link));
    } else {
        throw new Error(`NotImplemented for ${link}`)
    }
}

function sortBlockDate(metaA, metaB) {
    if (!metaA || !metaB) {
        return NaN;
    }
    if ('StartDate' in metaA || 'StartDate' in metaB) {
        return metaB.StartDate - metaA.StartDate;
    }
     if ('EventDate' in metaA || 'EventDate' in metaB) {
         return metaB.EventDate - metaA.EventDate;
     }
    return NaN;
}


module.exports = {
    mergeDicts,
    parseBlockType,
    parseBlockId,
    isHidden,
    isListVisible,
    listHeading,
    fieldHeadingFilter,
    canonicalKey,
    pageFields,
    parseWikiLink,
    getFileLinkName,
    sortBlockDate,
}
