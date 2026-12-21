// Reads a v1 note the way the v1 code saw it through Dataview, without
// Obsidian: frontmatter, inline fields, list items with the heading they sit
// under, and wikilinks grouped by heading. Only what v1 used is covered.
//
// Part of the v1 migrator; remove with it once v1 is no longer supported.
import * as yaml from 'js-yaml';

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const TASK = /^\[.\]\s+/;
const FENCE = /^\s*(```|~~~)/;
// `Key:: value` on a line of its own (also after a heading's #s). Formatting around the key is dropped, as Dataview does.
const LINE_FIELD = /^(?:\*\*|__)?([^:*_[\]()#>`][^:[\]()`]*?)(?:\*\*|__)?::\s*(.*)$/;
// `[key:: value]` and `(key:: value)` anywhere in a line.
const BRACKET_FIELD = /\[([^[\]:]+?)::\s*([^\]]*)\]|\(([^()]+?)::\s*([^)]*)\)/g;
const WIKILINK = /!?\[\[([^\]]+)\]\]/g;
const THEMATIC_BREAK = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

/**
 * Splits off YAML frontmatter. Dates and timestamps stay strings, as everywhere in v2.
 * Frontmatter that is not valid YAML throws, unless `lenient`: then it is
 * returned as text in `unreadable` (with the error), and `frontmatter` is empty.
 */
export function splitNote(text, { lenient = false } = {}) {
    if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
    }
    const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
    if (!m) {
        return { frontmatter: {}, body: text };
    }
    let frontmatter;
    try {
        frontmatter = yaml.load(m[1], { schema: yaml.CORE_SCHEMA }) ?? {};
    } catch (e) {
        if (!lenient) {
            throw e;
        }
        return { frontmatter: {}, body: text.slice(m[0].length), unreadable: { text: m[1], error: e.reason ?? e.message } };
    }
    if (typeof frontmatter !== 'object' || Array.isArray(frontmatter)) {
        frontmatter = {};
    }
    return { frontmatter, body: text.slice(m[0].length) };
}

/** "[[Folder/Note#Heading|Alias]]" -> "Note". */
export function linkTarget(inner) {
    const path = String(inner).split('|')[0].split('#')[0].trim();
    return path.split('/').pop().replace(/\.md$/, '');
}

function fieldValue(raw) {
    const value = raw.trim();
    return value === '' ? null : value;
}

/**
 * Parses a note body. Returns:
 *   fields    [{key, value}] in order (inline fields only; frontmatter is separate)
 *   lists     [{heading, text, depth}]; heading is null outside a content heading
 *   links     [{heading, level, targets}] wikilinks per heading, as v1's CV parser groups them
 *   runs      [[targets]] wikilinks (not embeds) between headings and `---` breaks, for old CVs without headings
 *   ignored   lines of text v1 did not read (kept for the report)
 *   hasCode   whether the note has code blocks (e.g. dataviewjs)
 */
export function parseBody(body) {
    const fields = [];
    const lists = [];
    const links = [];
    const runs = [[]];
    const ignored = [];
    let hasCode = false;
    let inFence = false;
    let heading = null; // the current heading's text; null before any heading
    let headingIsField = false;
    let lastItem = null;

    const lines = body.split(/\r?\n/);
    for (const line of lines) {
        if (FENCE.test(line)) {
            inFence = !inFence;
            hasCode = true;
            lastItem = null;
            continue;
        }
        if (inFence) {
            continue;
        }

        const h = HEADING.exec(line);
        if (h) {
            const text = h[2];
            const field = LINE_FIELD.exec(text);
            headingIsField = Boolean(field);
            if (field) {
                fields.push({ key: field[1].trim(), value: fieldValue(field[2]) });
            }
            heading = text;
            links.push({ heading: text, level: h[1].length, targets: [] });
            runs.push([]);
            lastItem = null;
            continue;
        }

        // Links count for the current heading wherever they are, as in v1's parseLinkGrouping.
        for (const m of line.matchAll(WIKILINK)) {
            if (links.length) {
                links[links.length - 1].targets.push(linkTarget(m[1]));
            }
            if (!m[0].startsWith('!')) {
                runs[runs.length - 1].push(linkTarget(m[1]));
            }
        }

        const item = LIST_ITEM.exec(line);
        if (item) {
            const depth = Math.floor(item[1].replace(/\t/g, '    ').length / 2);
            const text = item[2].replace(TASK, '').trim();
            lastItem = { heading: headingIsField ? null : heading, text, depth };
            lists.push(lastItem);
            continue;
        }
        // A more indented line right after an item continues it.
        if (lastItem && /^\s+\S/.test(line)) {
            lastItem.text += ` ${line.trim()}`;
            continue;
        }
        lastItem = null;

        if (THEMATIC_BREAK.test(line)) {
            runs.push([]);
            continue;
        }
        if (!line.trim()) {
            continue;
        }
        const whole = LINE_FIELD.exec(line.trim());
        if (whole) {
            fields.push({ key: whole[1].trim(), value: fieldValue(whole[2]) });
            continue;
        }
        const rest = line.replace(BRACKET_FIELD, (_m, k1, v1, k2, v2) => {
            fields.push({ key: (k1 ?? k2).trim(), value: fieldValue(v1 ?? v2) });
            return '';
        });
        // What is left once fields and links are taken out, minus the markup v1 CVs use to hide options.
        const leftover = rest.replace(WIKILINK, '').replace(/<\/?div[^>]*>/g, '').replace(/⚙/g, '').trim();
        if (leftover) {
            ignored.push(line.trim());
        }
    }
    return { fields, lists, links, runs: runs.filter(r => r.length), ignored, hasCode };
}

/** A v1 note as data: frontmatter and inline fields merged (inline first), plus the parsed body. */
export function readNote(text, { lenient = false } = {}) {
    const { frontmatter, body, unreadable } = splitNote(text, { lenient });
    const parsed = parseBody(body);
    const meta = {};
    const repeated = [];
    const add = (key, value) => {
        if (key in meta) {
            // Dataview turns a repeated field into a list.
            meta[key] = [...(Array.isArray(meta[key]) ? meta[key] : [meta[key]]), value];
            repeated.push(key);
        } else {
            meta[key] = value;
        }
    };
    for (const { key, value } of parsed.fields) {
        add(key, value);
    }
    for (const [key, value] of Object.entries(frontmatter)) {
        add(key, value);
    }
    return { frontmatter, body, meta, repeated: [...new Set(repeated)], unreadable, ...parsed };
}
