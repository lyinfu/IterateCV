// No imports: the app loads this file in the browser too, as /record-filter.js.

// The sidebar's filter language, after Obsidian's search: words, `operator:value`, `[Field:value]`,
// "quoted phrases", a leading - to negate, OR between terms, and parentheses to group.

/** What each operator matches, for the help list; `is:` takes one of IS_VALUES. */
export const OPERATORS = {
    file: 'the file name',
    title: 'the title',
    type: 'the type, by name or id',
    lang: 'the language code',
    is: 'what kind of record it is',
    uses: 'a record it uses',
    'used-by': 'a record that uses it',
};

export const IS_VALUES = {
    page: 'a page',
    block: 'a block',
    base: 'a block that variants use',
    variant: 'a block that uses another',
    unused: 'a block nothing uses',
    archived: 'an archived record',
};

/** Examples for the help list, each with what it finds. */
export const FILTER_EXAMPLES = [
    ['type:employment', 'blocks of a type'],
    ['is:unused', 'blocks no page or variant uses'],
    ['[StartDate:2020]', 'a field that contains a value'],
    ['[EndDate]', 'a field that is set; -[EndDate] one that is not'],
    ['uses:speedwagon', 'records that use a matching record'],
    ['lang:zh OR lang:en', 'either term'],
    ['-is:variant', 'leave out what a term matches'],
    ['is:archived', 'archived records, which the sidebar hides by default'],
    ['"hamon academy"', 'a phrase, spaces included'],
];

const fold = text => String(text ?? '').normalize('NFC').toLowerCase();

function readQuoted(text, at) {
    const end = text.indexOf('"', at + 1);
    return end === -1 ? [text.slice(at + 1), text.length] : [text.slice(at + 1, end), end + 1];
}

function fieldToken(inside) {
    const colon = inside.indexOf(':');
    const name = (colon === -1 ? inside : inside.slice(0, colon)).trim();
    if (colon === -1) {
        return { kind: 'field', name, value: null };
    }
    const value = inside.slice(colon + 1).trim().replace(/^"(.*)"$/, '$1');
    return { kind: 'field', name, value };
}

function wordToken(word) {
    if (word === 'OR') {
        return { kind: 'or' };
    }
    const match = /^([a-z-]+):(.*)$/i.exec(word);
    if (match && Object.hasOwn(OPERATORS, match[1].toLowerCase())) {
        return { kind: 'operator', name: match[1].toLowerCase(), value: match[2] };
    }
    return { kind: 'text', value: word };
}

function tokenize(text) {
    const tokens = [];
    let at = 0;
    while (at < text.length) {
        const char = text[at];
        if (/\s/.test(char)) {
            at++;
        } else if (char === '(' || char === ')') {
            tokens.push({ kind: char === '(' ? 'open' : 'close' });
            at++;
        } else if (char === '-') {
            if (at + 1 < text.length && !/\s/.test(text[at + 1])) {
                tokens.push({ kind: 'not' });
            }
            at++;
        } else if (char === '"') {
            const [value, next] = readQuoted(text, at);
            tokens.push({ kind: 'text', value });
            at = next;
        } else if (char === '[') {
            const end = text.indexOf(']', at);
            const stop = end === -1 ? text.length : end;
            tokens.push(fieldToken(text.slice(at + 1, stop)));
            at = stop + 1;
        } else {
            let word = '';
            while (at < text.length && !/[\s()]/.test(text[at])) {
                // An operator's value may be quoted: type:"a b".
                if (text[at] === '"' && /^[a-z-]+:$/i.test(word)) {
                    const [value, next] = readQuoted(text, at);
                    word += value;
                    at = next;
                    break;
                }
                word += text[at++];
            }
            tokens.push(wordToken(word));
        }
    }
    return tokens;
}

/** A tree of {and}, {or}, {not} and terms; null matches everything. Unbalanced parentheses are forgiven. */
function parse(tokens) {
    let at = 0;
    const peek = () => tokens[at];
    const unary = () => {
        if (!peek() || ['or', 'close'].includes(peek().kind)) {
            return null;
        }
        if (peek()?.kind === 'not') {
            at++;
            const operand = unary();
            return operand && { not: operand };
        }
        if (peek()?.kind === 'open') {
            at++;
            const inner = any();
            if (peek()?.kind === 'close') {
                at++;
            }
            return inner;
        }
        const term = tokens[at++];
        // An operator with no value yet, as while typing it, holds back nothing.
        return term.kind === 'operator' && term.value === '' ? null : term;
    };
    const all = () => {
        const terms = [];
        while (at < tokens.length && !['or', 'close'].includes(peek().kind)) {
            const term = unary();
            if (term) {
                terms.push(term);
            }
        }
        return terms.length > 1 ? { and: terms } : terms[0] ?? null;
    };
    const any = () => {
        const options = [all()];
        while (peek()?.kind === 'or') {
            at++;
            options.push(all());
        }
        const kept = options.filter(Boolean);
        return kept.length > 1 ? { or: kept } : kept[0] ?? null;
    };
    let tree = any();
    // A stray ")" ends nothing: the terms after it still count.
    while (at < tokens.length) {
        at++;
        const rest = any();
        tree = tree && rest ? { and: [tree, rest] } : tree ?? rest;
    }
    return tree;
}

function problemsOf(node, problems = []) {
    if (!node) {
        return problems;
    }
    for (const child of node.and ?? node.or ?? (node.not ? [node.not] : [])) {
        problemsOf(child, problems);
    }
    if (node.kind === 'operator' && node.name === 'is' && node.value && !Object.hasOwn(IS_VALUES, fold(node.value))) {
        problems.push(`"is:${node.value}" is not a filter: is: takes ${Object.keys(IS_VALUES).join(', ')}.`);
    }
    return problems;
}

const isSet = value => value !== null && value !== undefined && value !== ''
    && !(Array.isArray(value) && value.length === 0);

function holds(value, wanted) {
    if (Array.isArray(value)) {
        return value.some(listItem => holds(listItem, wanted));
    }
    const text = value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    return fold(text).includes(wanted);
}

function fieldMatches(item, name, value) {
    const fields = item.fields && typeof item.fields === 'object' ? item.fields : {};
    const key = Object.keys(fields).find(k => fold(k) === fold(name));
    const field = key === undefined ? undefined : fields[key];
    if (value === null) {
        return isSet(field);
    }
    if (value === '') {
        return !isSet(field);
    }
    return isSet(field) && holds(field, fold(value));
}

const namedBy = (record, value) => fold(record.id).includes(value) || fold(record.title).includes(value);

function operatorMatches(item, { name, value }, index) {
    const wanted = fold(value);
    switch (name) {
    case 'file':
        return fold(`${item.id}.icv.md`).includes(wanted);
    case 'title':
        return fold(item.title).includes(wanted);
    case 'type':
        return fold(item.type).includes(wanted) || fold(index.typeNameOf(item)).includes(wanted);
    case 'lang':
        return fold(item.lang) === wanted || fold(item.lang).startsWith(`${wanted}-`);
    case 'uses':
        return (item.uses ?? []).some(id => namedBy(index.blocks.get(id) ?? { id }, wanted));
    case 'used-by':
        return index.usersOf(item).some(user => namedBy(user, wanted));
    case 'is':
        return isMatches(item, wanted, index);
    default:
        return false;
    }
}

function isMatches(item, value, index) {
    const isBlock = item.collection === 'blocks';
    switch (value) {
    case 'page':
        return item.collection === 'pages';
    case 'block':
        return isBlock;
    case 'base':
        return isBlock && index.usersOf(item).some(user => user.collection === 'blocks');
    case 'variant':
        return isBlock && (item.uses ?? []).length > 0;
    case 'unused':
        return isBlock && index.usersOf(item).length === 0;
    case 'archived':
        return !!item.archived;
    default:
        return false;
    }
}

function matches(node, item, index) {
    if (node.and) {
        return node.and.every(child => matches(child, item, index));
    }
    if (node.or) {
        return node.or.some(child => matches(child, item, index));
    }
    if (node.not) {
        return !matches(node.not, item, index);
    }
    switch (node.kind) {
    case 'text':
        return fold(`${item.title ?? ''} ${item.id}.icv.md`).includes(fold(node.value));
    case 'field':
        return fieldMatches(item, node.name, node.value);
    case 'operator':
        return operatorMatches(item, node, index);
    default:
        return true;
    }
}

/**
 * What the filter needs to know about the records beyond each one: items are
 * {collection, id, title, type, lang, fields, uses, archived}, `uses` being the ids of the blocks it uses.
 */
export function indexRecords({ pages = [], blocks = [], typeNameOf = item => item.type }) {
    const usersById = new Map();
    for (const item of [...pages, ...blocks]) {
        for (const id of item.uses ?? []) {
            if (!usersById.has(id)) {
                usersById.set(id, []);
            }
            usersById.get(id).push(item);
        }
    }
    return {
        blocks: new Map(blocks.map(b => [b.id, b])),
        usersOf: item => (item.collection === 'blocks' ? usersById.get(item.id) : null) ?? [],
        typeNameOf,
    };
}

function mentions(node, name, value) {
    if (!node) {
        return false;
    }
    const children = node.and ?? node.or ?? (node.not ? [node.not] : []);
    return children.some(child => mentions(child, name, value))
        || (node.kind === 'operator' && node.name === name && fold(node.value) === value);
}

/** The filter typed, as {empty, problems, mentions(name, value), test(item, index)}. */
export function compileFilter(text) {
    const tree = parse(tokenize(String(text ?? '')));
    return {
        empty: !tree,
        problems: problemsOf(tree),
        mentions: (name, value) => mentions(tree, name, fold(value)),
        test: (item, index) => !tree || matches(tree, item, index),
    };
}
