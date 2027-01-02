// Nunjucks filters available to every template.
import MarkdownIt from 'markdown-it';
import nunjucks from 'nunjucks';

// Records are the user's own data, so HTML in them is allowed (e.g. an <a> in a contact field).
const md = new MarkdownIt({ html: true, linkify: true, breaks: false });

const safe = s => new nunjucks.runtime.SafeString(s);

/** Parses "yyyy", "yyyy-mm" or "yyyy-mm-dd"; null for anything else. */
export function parseDate(value) {
    const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(String(value ?? '').trim());
    if (!m) {
        return null;
    }
    return { year: +m[1], month: m[2] ? +m[2] : null, day: m[3] ? +m[3] : null };
}

const DATE_TOKENS = ['yyyy', 'yy', 'MMMM', 'MMM', 'MM', 'M', 'LLLL', 'LLL', 'dd', 'd'];
// Quoted text, or a run of one letter (as in date-fns), or any other text.
const DATE_FORMAT_PIECES = /'(?:[^']|'')*'?|([A-Za-z])\1*|[^'A-Za-z]+/g;

const BRACKETS = { '(': ')', '[': ']', '{': '}', '（': '）', '［': '］', '【': '】', '〔': '〕', '「': '」', '『': '』', '《': '》', '〈': '〉' };
const CLOSERS = new Set(Object.values(BRACKETS));

/** The positions of the brackets in `text` that have no partner. */
function unpairedBrackets(text) {
    const open = [];
    const unpaired = [];
    [...text].forEach((c, i) => {
        if (Object.hasOwn(BRACKETS, c)) {
            open.push(i);
        } else if (CLOSERS.has(c)) {
            const last = open.at(-1);
            if (last !== undefined && BRACKETS[[...text][last]] === c) {
                open.pop();
            } else {
                unpaired.push(i);
            }
        }
    });
    return [...open, ...unpaired];
}

/** `text` without brackets left unpaired, and the space on their outer side: "1937 (" is "1937". */
function withoutUnpairedBrackets(text) {
    const chars = [...text];
    for (const i of unpairedBrackets(text).sort((a, b) => b - a)) {
        let from = i;
        let to = i + 1;
        if (Object.hasOwn(BRACKETS, chars[i])) {
            while (from > 0 && /\s/.test(chars[from - 1])) from--;
        } else {
            while (to < chars.length && /\s/.test(chars[to])) to++;
        }
        chars.splice(from, to - from);
    }
    return chars.join('');
}

/** The month's name in `lang`: as it reads after a day ("5 марта"), or on its own ("март"), in a long or short style. */
function monthName(lang, date, style, afterDay) {
    const name = options => new Intl.DateTimeFormat(lang, { timeZone: 'UTC', ...options })
        .formatToParts(new Date(Date.UTC(date.year, date.month - 1, date.day ?? 1)))
        .find(part => part.type === 'month').value;
    const inDate = afterDay ? name({ day: 'numeric', month: style }) : null;
    return inDate && !/^\d+$/.test(inDate) ? inDate : name({ month: style });
}

/**
 * The parts of a date format, as `[text, part, text, …, part, text]`. Text in
 * single quotes is kept as written ('' is a quote mark); `unknown` lists
 * letters outside quotes that are not date parts.
 */
export function parseDateFormat(format) {
    const parts = [''];
    let unquoted = '';
    for (const [piece] of format.matchAll(DATE_FORMAT_PIECES)) {
        if (DATE_TOKENS.includes(piece)) {
            parts.push(piece, '');
            unquoted += piece;
            continue;
        }
        const quoted = piece.startsWith("'");
        parts[parts.length - 1] += quoted ? piece.replace(/^'|'$/g, '').replaceAll("''", "'") || "'" : piece;
        unquoted += quoted ? ' ' : piece;
    }
    const unknown = (unquoted.match(/[A-Za-z]+/g) ?? [])
        .filter(word => word.match(/([A-Za-z])\1*/g).some(run => !DATE_TOKENS.includes(run)));
    return { parts, unknown: [...new Set(unknown)] };
}

/**
 * Formats a "yyyy", "yyyy-mm" or "yyyy-mm-dd" date with a format of
 * yyyy, yy, MMMM (March), MMM (Mar), MM, M, dd, d, and LLLL or LLL for a
 * month's name as it reads on its own; other text goes in single quotes.
 * Names follow `lang`. A part the date does not have is left out with the
 * text after it, or, when none follows or it closes a bracket, the text
 * before it; a bracket left without its partner goes too. Empty values
 * give `fallback`; values that are not dates are returned as written.
 */
export function formatDate(value, format = 'MMM yyyy', fallback = '', lang = 'en') {
    if (value === null || value === undefined || value === '') {
        return fallback;
    }
    const date = parseDate(value);
    if (!date) {
        return String(value);
    }
    const { parts } = parseDateFormat(format);
    const hasDay = date.day !== null && parts.some((part, i) => i % 2 && part.startsWith('d'));
    const named = (style, afterDay) => (date.month ? monthName(lang, date, style, afterDay) : '');
    const numbered = (n, width) => (n ? String(n).padStart(width, '0') : '');
    const tokens = {
        yyyy: () => String(date.year),
        yy: () => String(date.year % 100).padStart(2, '0'),
        MMMM: () => named('long', hasDay),
        MMM: () => named('short', hasDay),
        LLLL: () => named('long', false),
        LLL: () => named('short', false),
        MM: () => numbered(date.month, 2),
        M: () => numbered(date.month, 1),
        dd: () => numbered(date.day, 2),
        d: () => numbered(date.day, 1),
    };
    const values = parts.map((part, i) => (i % 2 ? tokens[part]() : part));
    for (let i = values.length - 2; i > 0; i -= 2) {
        if (values[i] === '') {
            const after = values[i + 1];
            values[after !== '' && !CLOSERS.has([...after][0]) ? i + 1 : i - 1] = '';
        }
    }
    const text = values.join('');
    // Brackets the format pairs stay paired when a part between them goes.
    const paired = !unpairedBrackets(parts.filter((part, i) => i % 2 === 0).join('')).length;
    return paired ? withoutUnpairedBrackets(text) : text;
}

/**
 * Groups block content for templates: consecutive plain items form a group
 * with no heading; `{Heading: [items]}` forms a group with that heading.
 * Headings starting with "-" are hidden, together with their items.
 */
export function groupContent(content) {
    const groups = [];
    for (const item of Array.isArray(content) ? content : []) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
            for (const [heading, items] of Object.entries(item)) {
                if (!heading.startsWith('-')) {
                    groups.push({ heading, items: (Array.isArray(items) ? items : [items]).map(String) });
                }
            }
        } else if (item !== null && item !== undefined) {
            const last = groups[groups.length - 1];
            if (last && last.heading === null) {
                last.items.push(String(item));
            } else {
                groups.push({ heading: null, items: [String(item)] });
            }
        }
    }
    return groups;
}

export function installFilters(env) {
    env.addFilter('md', s => safe(md.render(String(s ?? ''))));
    env.addFilter('mdi', s => safe(md.renderInline(String(s ?? ''))));
    env.addFilter('date', function (value, format, fallback) {
        const unknown = typeof format === 'string' ? parseDateFormat(format).unknown : [];
        if (unknown.length) {
            this.ctx?.warn?.(`date format "${format}": put text in single quotes, as '${unknown.join("', '")}'`);
        }
        return formatDate(value, format, fallback, this.ctx?.lang ?? 'en');
    });
    env.addFilter('quoteComma', s => (String(s).includes(',') ? `“${s}”` : s));
    env.addFilter('groups', groupContent);
    env.addFilter('compact', list => (Array.isArray(list) ? list.filter(x => x !== null && x !== undefined && x !== '') : []));
}
