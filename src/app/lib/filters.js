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

/**
 * Formats a date with yyyy, MMMM (January), MMM (Jan), MM, M, dd, d.
 * Month names follow `lang`. Empty values give `fallback`; values that are
 * not dates are returned as written.
 */
export function formatDate(value, format = 'MMM yyyy', fallback = '', lang = 'en') {
    if (value === null || value === undefined || value === '') {
        return fallback;
    }
    const d = parseDate(value);
    if (!d) {
        return String(value);
    }
    const monthName = style => {
        if (!d.month) {
            return '';
        }
        return new Intl.DateTimeFormat(lang, { month: style, timeZone: 'UTC' })
            .format(new Date(Date.UTC(d.year, d.month - 1, 1)));
    };
    const tokens = {
        yyyy: () => String(d.year),
        MMMM: () => monthName('long'),
        MMM: () => monthName('short'),
        MM: () => (d.month ? String(d.month).padStart(2, '0') : ''),
        M: () => (d.month ? String(d.month) : ''),
        dd: () => (d.day ? String(d.day).padStart(2, '0') : ''),
        d: () => (d.day ? String(d.day) : ''),
    };
    // A part the date does not have is left out, with the text between it and the next part.
    const parts = format.split(/(yyyy|MMMM|MMM|MM|M|dd|d)/);
    const values = parts.map((part, i) => (i % 2 ? tokens[part]() : part));
    const lastToken = values.length - 2;
    return values.filter((value, i) => {
        if (i % 2) {
            return value !== '';
        }
        const between = i > 0 && i <= lastToken;
        return !between || (values[i - 1] !== '' && values[i + 1] !== '');
    }).join('');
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
        return formatDate(value, format, fallback, this.ctx?.lang ?? 'en');
    });
    env.addFilter('quoteComma', s => (String(s).includes(',') ? `“${s}”` : s));
    env.addFilter('groups', groupContent);
    env.addFilter('compact', list => (Array.isArray(list) ? list.filter(x => x !== null && x !== undefined && x !== '') : []));
}
