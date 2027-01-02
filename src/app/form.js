// The Fields view (named form in the code): the `fields` of a block, or of one page entry, as a form
// laid out from its type's schema (described by lib/field-schema.js), and for
// a page, its own details too: title, language, remarks and theme. Like the
// Write view, it works on the editor's text: a change rewrites only the keys
// it changed, so Save, Revert and the preview work as for typing.
//
// In a variant, or an entry that uses a block, each field is in one of three
// states: inherited (not written here), its own value, or its own empty value,
// which overrides the inherited one with nothing.
import { dumpYaml, parseLink, parseYaml } from '/builder.js';
import { isPlainNumber, PARTIAL_DATE } from '/field-schema.js';
import { entryKeyLines, locate } from '/section-lines.js';
import { spliceTopLevelKey, topLevelKeyLines } from '/top-level-key.js';
import { mountEntryPicker, readEntry, readYaml, withEntryKey } from '/writer.js';
import { el, markUnavailable } from '/ui.js';

// A page's keys, in the order its schema lists them, so a key written anew goes where it would be expected.
const PAGE_KEY_ORDER = ['type', 'title', 'lang', 'remarks', 'options', 'sections', 'references', 'fields', 'metadata'];

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEmpty = v => v === undefined || v === null || v === '';
const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mappingOf = text => {
    try {
        return parseYaml(text);
    } catch {
        return null;
    }
};

// ---------- writing fields

/**
 * The YAML lines of `fields`, or none to remove the key; an empty value is
 * written `Name:`, as overrides usually are. Given `written`, the key's lines
 * as they are, only the fields that changed are rewritten: the others, and
 * comments, stay as written.
 */
export function fieldsLines(fields, written = []) {
    if (fields === undefined) {
        return [];
    }
    return splicedFieldsLines(fields, written) ?? dumpedFieldsLines(fields);
}

function fieldLines(name, value) {
    const dumped = dumpYaml({ [name]: value }).replace(/\s+$/, '').split('\n');
    return value === null ? dumped.map(line => line.replace(/: null$/, ':')) : dumped;
}

function dumpedFieldsLines(fields) {
    const entries = Object.entries(fields);
    if (!entries.length) {
        return ['fields: {}'];
    }
    const lines = entries.flatMap(([name, value]) => fieldLines(name, value));
    return ['fields:', ...lines.map(line => `  ${line}`)];
}

/** `written` with only the fields that changed rewritten; null when it is not a block mapping, or the result would not read as `fields`. */
function splicedFieldsLines(fields, written) {
    const [head, ...children] = written;
    const indent = children.find(line => /^\s+[^\s#]/.test(line))?.search(/\S/);
    const isComment = line => /^\s*(#.*)?$/.test(line);
    if (!/^fields\s*:\s*(#.*)?$/.test(head ?? '') || !indent || !Object.keys(fields).length
        || children.some(line => !isComment(line) && !line.startsWith(' '.repeat(indent)))) {
        return null;
    }
    let body = children.map(line => line.slice(Math.min(indent, line.search(/\S|$/)))).join('\n');
    const was = mappingOf(body);
    if (!was) {
        return null;
    }
    const names = Object.keys(fields);
    for (const name of new Set([...Object.keys(was), ...names])) {
        const kept = Object.hasOwn(fields, name);
        if (kept === Object.hasOwn(was, name) && sameData(was[name], fields[name])) {
            continue;
        }
        const later = names.slice(names.indexOf(name) + 1);
        body = spliceTopLevelKey(body, name, kept ? fieldLines(name, fields[name]) : [], { before: later });
    }
    const lines = [head, ...body.replace(/\s+$/, '').split('\n').map(line => (line ? ' '.repeat(indent) + line : line))];
    const read = mappingOf(lines.join('\n'))?.fields;
    return isMapping(read) && sameData(read, fields) && sameData(Object.keys(read), names) ? lines : null;
}

/**
 * `fields` with `name` set to `value`, or removed when it is undefined. A field
 * already there keeps its place; a new one goes where `order` (the schema's)
 * puts it among the fields it lists, or at the end.
 */
export function withField(fields, name, value, order = []) {
    if (value === undefined) {
        const { [name]: removed, ...rest } = fields;
        return rest;
    }
    if (Object.hasOwn(fields, name)) {
        return { ...fields, [name]: value };
    }
    const entries = Object.entries(fields);
    const rank = order.indexOf(name);
    let at = entries.length;
    if (rank >= 0) {
        const later = entries.findIndex(([key]) => order.indexOf(key) > rank);
        const lastListed = entries.findLastIndex(([key]) => order.includes(key));
        at = later >= 0 ? later : lastListed + 1 || entries.length;
    }
    entries.splice(at, 0, [name, value]);
    return Object.fromEntries(entries);
}

/**
 * What an emptied input or choice writes: back to not written for a field that
 * was not, else null; never written for one whose descriptor says `unsetWhenEmpty`.
 */
const emptyValue = (original, descriptor = {}) => (original === undefined || descriptor.unsetWhenEmpty ? undefined : null);

/** What an empty text input shows, as a placeholder: whether it holds empty text (""), or what a date looks like. */
export function placeholderOf(value, kind) {
    if (value === '') {
        return 'empty';
    }
    return kind === 'date' ? 'yyyy-mm-dd' : '';
}

/** What an input shows for a value. */
export const displayValue = value => (value === undefined || value === null ? '' : String(value));

/**
 * The value to write for what was typed: `original` (the value when the form
 * was laid out) when the text still shows it, so a value left alone stays as
 * written; empty is null, written `Name:` as in the Raw view, or undefined (not
 * written) for a field that was not written; a plain number is a number where
 * the schema takes numbers, as the Raw view reads it; anything else is text,
 * kept as typed. The schema does not change what an empty input writes.
 * Typing only happens in a field being edited, so "" emptied again is null
 * too: "" is kept only while it is not edited.
 */
export function valueFromInput(text, descriptor, original) {
    if (text !== '' && !isMapping(original) && !Array.isArray(original) && text === displayValue(original) && original !== undefined) {
        return original;
    }
    if (text === '') {
        return emptyValue(original, descriptor);
    }
    return descriptor.numbers && isPlainNumber(text) ? Number(text) : text;
}

/** The value to write for what was typed in a list item: as valueFromInput, but an item is always there, so empty is "". */
export const itemFromInput = (text, descriptor, original) => (text === '' ? '' : valueFromInput(text, descriptor, original));

// ---------- targets: where the fields are kept
//
// As in the Write view, a target reads the editor's text as {data} (the
// mapping holding `fields`) or {problem}, writes `fields` back (undefined
// removes it), and gives the line to show in the Raw view. A target that edits
// other keys says which with fieldsOf(data), and how they are laid out with
// describe(ctx), as a type's descriptors would.

/** A block's own fields: the `fields` key of its YAML. */
export const blockFields = {
    subject: 'variant',
    read: text => readYaml(text, 'Fields'),
    write: (text, fields) => spliceTopLevelKey(text, 'fields', fieldsLines(fields, topLevelKeyLines(text, 'fields')), { before: ['content', 'metadata'] }),
    line: text => text.split('\n').findIndex(line => /^fields\s*:/.test(line)),
};

/** The fields of a page's `sections[si].blocks[bi]`, which override those of the block it uses for this page only. */
export function entryFields(si, bi) {
    return {
        subject: 'entry',
        read: text => readEntry(text, si, bi, { shown: 'fields', view: 'Fields' }),
        write: (text, fields) => withEntryKey(text, si, bi, 'fields', fields, fieldsLines(fields, entryKeyLines(text, si, bi, 'fields')), { before: ['content'] }),
        line: text => locate(text, si, bi),
    };
}

/** The line of field `name`, at or after the line where its `fields` start; `start` when it is not found. */
function fieldLine(text, start, name) {
    if (start < 0) {
        return start;
    }
    const lines = text.split('\n');
    const pattern = new RegExp(`^\\s+["']?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*:`);
    const at = lines.findIndex((line, i) => i > start && pattern.test(line));
    return at < 0 ? start : at;
}

/**
 * A page's details, as the form edits them: its title, lang and remarks, and
 * the theme of its options, those written; a theme under options that are not
 * a mapping is left to the Raw view.
 */
export function pageDetailsOf(page) {
    const details = {};
    for (const key of ['title', 'lang', 'remarks']) {
        if (Object.hasOwn(page, key)) {
            details[key] = page[key];
        }
    }
    if (isMapping(page.options?.icv) && Object.hasOwn(page.options.icv, 'theme')) {
        details.theme = page.options.icv.theme;
    }
    return details;
}

/** `text` with `key` written as `value`, or taken out when it is undefined, where the page's key order puts it. */
function withPageKey(text, key, value) {
    const lines = value === undefined ? [] : dumpYaml({ [key]: value }).replace(/\s+$/, '').split('\n');
    return spliceTopLevelKey(text, key, lines, { before: PAGE_KEY_ORDER.slice(PAGE_KEY_ORDER.indexOf(key) + 1) });
}

/** `options` with `options.icv[key]` set, or taken out when `value` is undefined; undefined when nothing is left. */
function withAppOption(options, key, value) {
    const icv = { ...options.icv };
    if (value === undefined) {
        delete icv[key];
    } else {
        icv[key] = value;
    }
    const out = { ...options, icv };
    if (!Object.keys(icv).length) {
        delete out.icv;
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * The details of a page: the keys of the page itself that pageDetailsOf
 * reads. Only the keys that changed are written: the theme rewrites
 * `options`, and options left empty are taken out.
 */
export const pageDetails = {
    subject: 'page',
    read: text => readYaml(text, 'Fields'),
    fieldsOf: pageDetailsOf,
    write(text, details = {}) {
        const page = readYaml(text, 'Fields').data ?? {};
        const before = pageDetailsOf(page);
        let written = text;
        for (const key of ['title', 'lang', 'remarks']) {
            if (!sameData(details[key], before[key])) {
                written = withPageKey(written, key, details[key]);
            }
        }
        const options = page.options ?? {};
        if (!sameData(details.theme, before.theme) && writableOptions(options)) {
            written = withPageKey(written, 'options', withAppOption(options, 'theme', details.theme));
        }
        return written;
    },
    line: text => Math.max(0, text.split('\n').findIndex(line => /^title\s*:/.test(line))),
};

/** Whether the page's options can be rewritten: a mapping, with `icv` a mapping too, or none. */
const writableOptions = options => isMapping(options) && (options.icv === undefined || isMapping(options.icv));

/**
 * The page's own sizes, options.icv.adjust, as `text` gives them: a mapping,
 * or null when it has none, or they, or the text, cannot be read.
 */
export function pageAdjustOf(text) {
    const adjust = readYaml(text, 'Fields').data?.options?.icv?.adjust;
    return isMapping(adjust) ? adjust : null;
}

/**
 * `text` with `adjust` as the page's options.icv.adjust, or without it when
 * null; `options` is rewritten, its other keys kept. Null when the text or
 * its options cannot be read as mappings, so the Raw view is needed.
 */
export function withPageAdjust(text, adjust) {
    const { data: page } = readYaml(text, 'Fields');
    const options = page?.options ?? {};
    if (!isMapping(page) || !writableOptions(options)) {
        return null;
    }
    return withPageKey(text, 'options', withAppOption(options, 'adjust', adjust ?? undefined));
}

/**
 * How the form lays out a page's details. `themes` are those for the page's
 * type, [{id, name}]; left empty, a page gets the app's default theme and
 * language. Each is taken out when it is emptied, as a page needs none of them.
 */
export function pageDescriptors({ themes = [], defaultTheme, defaultLang }) {
    const nameOf = id => themes.find(theme => theme.id === id)?.name ?? id;
    const key = (name, title, kind, more = {}) => ({ name, title, kind, required: false, nullable: false, unsetWhenEmpty: true, ...more });
    return {
        fields: [
            key('title', 'Title', 'text'),
            key('lang', 'Language', 'text', { description: `A language code, such as en or zh${defaultLang ? `; empty: ${defaultLang}, the app’s default` : ''}` }),
            key('remarks', 'Remarks', 'note', { description: 'Notes for yourself; not shown in the CV' }),
            key('theme', 'Theme', 'choice', {
                options: themes.map(theme => theme.id),
                optionLabels: themes.map(theme => theme.name),
                description: defaultTheme ? `Empty: ${nameOf(defaultTheme)}, the app’s default` : undefined,
            }),
        ],
        open: false,
    };
}

// ---------- the rows of the form

const unlisted = name => ({ name, kind: 'text', required: false, nullable: true, numbers: 'also' });

/** Whether a value can be edited as `kind`; one that cannot is left to the Raw view. */
function fitsKind(value, kind) {
    if (value === undefined || value === null) {
        return kind !== 'raw';
    }
    switch (kind) {
        case 'text':
        case 'date':
            return typeof value === 'string' || typeof value === 'number';
        case 'note':
            return typeof value === 'string';
        case 'choice':
            return !isMapping(value) && !Array.isArray(value);
        case 'toggle':
            return typeof value === 'boolean';
        case 'list':
            return Array.isArray(value) && value.every(item => typeof item === 'string' || typeof item === 'number');
        default:
            return false;
    }
}

/**
 * The form's rows: the schema's fields in its order, then the others, own
 * ones first: [{name, descriptor, listed, own, value, inherited, kind}].
 * `own` is the fields written here; `inherited` those of the block used, or
 * undefined when nothing is inherited.
 */
export function fieldRows(described, own, inherited) {
    const listed = described?.fields ?? [];
    const listedNames = new Set(listed.map(d => d.name));
    const others = [...new Set([...Object.keys(own), ...Object.keys(inherited ?? {})])].filter(name => !listedNames.has(name));
    return [
        ...listed.map(descriptor => ({ descriptor, listed: true })),
        ...others.map(name => ({ descriptor: unlisted(name), listed: false })),
    ].map(({ descriptor, listed: isListed }) => {
        const { name } = descriptor;
        const isOwn = Object.hasOwn(own, name);
        const value = isOwn ? own[name] : undefined;
        const inheritedValue = inherited?.[name];
        const shown = isOwn ? value : inheritedValue;
        return {
            name, descriptor, listed: isListed, own: isOwn, value, inherited: inheritedValue,
            kind: fitsKind(shown, descriptor.kind) ? descriptor.kind : 'raw',
        };
    });
}

function patternProblem(descriptor, text) {
    let pattern;
    try {
        pattern = new RegExp(descriptor.pattern, 'u');
    } catch {
        return null;
    }
    if (pattern.test(text)) {
        return null;
    }
    return descriptor.description ? `Expected: ${descriptor.description}` : 'Does not match the pattern its schema asks for';
}

/**
 * Whether a field must have a value. As in JSON Schema, `required` asks only
 * for the field to be written, so a required field that may be null may be
 * left empty.
 */
export const needsValue = descriptor => descriptor.required && !descriptor.nullable;

/**
 * What is wrong with a row's value, as its schema says: the checks that need
 * only the field itself, as the whole block is checked when it renders.
 */
export function fieldProblems(row) {
    const { descriptor } = row;
    // Values come from JSON or YAML, where a field written empty is null: undefined is a field not written.
    const written = row.own || row.inherited !== undefined;
    const value = row.own ? row.value : row.inherited;
    if (!written) {
        if (!descriptor.required) {
            return [];
        }
        return [descriptor.nullable ? `Required, though it may be empty (written “${descriptor.name}:”)` : 'Required'];
    }
    if (value === null) {
        return descriptor.nullable ? [] : [needsValue(descriptor) ? 'Required' : 'Needs a value, or remove the field'];
    }
    if (!row.own || row.kind === 'raw' || row.kind === 'list') {
        return [];
    }
    if (value === '' && needsValue(descriptor) && (descriptor.kind === 'date' || descriptor.minLength >= 1)) {
        return ['Required'];
    }
    if (value === '' && descriptor.kind === 'date') {
        return ['Empty text isn’t a date: write one, or remove the field'];
    }
    const problems = [];
    const text = String(value);
    // As in JSON Schema, a number gets only the number checks, and text only the text ones.
    if (row.kind === 'text' && (typeof value === 'number' || descriptor.numbers === 'only')) {
        return numberProblems(descriptor, value);
    }
    if (descriptor.kind === 'date' && !PARTIAL_DATE.test(text)) {
        problems.push('Write a date as yyyy, yyyy-mm or yyyy-mm-dd');
    } else if (descriptor.pattern !== undefined) {
        problems.push(patternProblem(descriptor, text));
    }
    if (descriptor.minLength !== undefined && [...text].length < descriptor.minLength) {
        problems.push(`At least ${descriptor.minLength} character${descriptor.minLength === 1 ? '' : 's'}`);
    }
    if (descriptor.maxLength !== undefined && [...text].length > descriptor.maxLength) {
        problems.push(`At most ${descriptor.maxLength} character${descriptor.maxLength === 1 ? '' : 's'}`);
    }
    if (descriptor.options && !descriptor.options.includes(value)) {
        problems.push('Not one of the choices');
    }
    return problems.filter(Boolean);
}

/** What is wrong with a value of a field that takes numbers, as its schema says; a plain number in text is read as one, as checks do. */
function numberProblems(descriptor, written) {
    const value = isPlainNumber(written) ? Number(written) : written;
    if (typeof value !== 'number') {
        return [descriptor.integer ? 'Write a whole number' : 'Write a number, such as 12 or 1.5'];
    }
    if (descriptor.integer && !Number.isInteger(value)) {
        return ['Write a whole number'];
    }
    const checks = [
        ['minimum', limit => value < limit, limit => `At least ${limit}`],
        ['exclusiveMinimum', limit => value <= limit, limit => `More than ${limit}`],
        ['maximum', limit => value > limit, limit => `At most ${limit}`],
        ['exclusiveMaximum', limit => value >= limit, limit => `Less than ${limit}`],
        // As JSON Schema checks it: the quotient is whole, near enough for decimals such as 0.1.
        ['multipleOf', step => Math.abs(value / step - Math.round(value / step)) > 1e-9, step => `A multiple of ${step}`],
    ];
    return checks
        .filter(([key, fails]) => typeof descriptor[key] === 'number' && fails(descriptor[key]))
        .map(([key, , message]) => message(descriptor[key]));
}

/** What the page's Fields view lists for an entry. */
export function entryFieldsState(entry) {
    if (!isMapping(entry)) {
        return 'not a block';
    }
    if ('raw' in entry) {
        return 'Markdown';
    }
    if (entry.use === undefined || entry.use === null) {
        return 'in this page';
    }
    const count = isMapping(entry.fields) ? Object.keys(entry.fields).length : 0;
    return count ? `${count} own field${count === 1 ? '' : 's'}` : 'inherited';
}

// ---------- the view

let idCount = 0;
const nextId = () => `f-field-${++idCount}`;

/** A one-line summary of a value the form leaves to the Raw view. */
const summary = value => {
    const text = dumpYaml(value).replace(/\s+/g, ' ').trim();
    return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/** Marks an empty text input that holds empty text (""), for the eye and for screen readers, which may not read placeholders. */
function describeEmpty(input, value, kind) {
    input.placeholder = placeholderOf(value, kind);
    if (value === '') {
        input.setAttribute('aria-description', 'empty text');
    } else {
        input.removeAttribute('aria-description');
    }
}

/**
 * The inputs of a list field, one per item, with × to remove one and + Item
 * to add one; `onChange(items)` gets the whole list after each change.
 */
function listControl({ id, items, editable, descriptor, onChange }) {
    const container = el('div', { className: 'f-list', id, role: 'group' });
    const itemDescriptor = { kind: 'text', numbers: descriptor.numbers };
    let current = [...items];

    function lay(focusAt) {
        const rows = current.map((item, i) => {
            const input = el('input', { type: 'text', value: displayValue(item), readOnly: !editable, ariaLabel: `${descriptor.title ?? descriptor.name}, item ${i + 1}` });
            input.addEventListener('input', () => {
                current = current.with(i, itemFromInput(input.value, itemDescriptor, items[i]));
                onChange(current);
            });
            const remove = editable ? el('button', {
                className: 'small', textContent: '×', title: 'Remove this item', ariaLabel: `Remove item ${i + 1}`,
                onclick: () => {
                    current = current.toSpliced(i, 1);
                    items = items.toSpliced(i, 1);
                    onChange(current);
                    lay(Math.min(i, current.length - 1));
                },
            }) : null;
            return el('div', { className: 'f-list-item' }, input, remove);
        });
        const add = editable ? el('button', {
            className: 'small f-list-add', textContent: '+ Item', onclick: () => {
                current = [...current, ''];
                onChange(current);
                lay(current.length - 1);
            },
        }) : null;
        container.replaceChildren(...rows, add ?? '');
        if (focusAt !== undefined) {
            (container.querySelectorAll('input')[focusAt] ?? add)?.focus();
        }
    }

    lay();
    return container;
}

/**
 * Mounts the Fields view of a block in `container`, or of a page entry with
 * `target` from entryFields. `ctx`:
 *   readOnly                      shows the fields, and offers nothing that would change them
 *   getText(), setText(text)      the editor's text
 *   typeFields(typeId)            the type's field descriptors, {fields, open}, or null
 *   typeName(typeId)              the type's name
 *   loadBlock(id)                 a stored block's {title, type, fields}, resolved; null when it cannot be
 *   openBlock(id), showInText(line), locate()   as for the Write view; locate is optional
 *   pageDescriptors()             for the page's details: pageDescriptors(…) of the themes and defaults
 */
export function mountForm(container, ctx, target = blockFields) {
    const fieldsOf = target.fieldsOf ?? (data => data.fields);
    const describedFor = typeId => (target.describe ? target.describe(ctx) : typeId ? ctx.typeFields(typeId) : null);
    const status = el('span', { className: 'w-status' });
    const notice = el('div', { className: 'w-notice', hidden: true });
    const form = el('div', { className: 'f-form' });
    const locate = ctx.locate
        ? el('button', { className: 'small', textContent: 'Locate', title: 'Scroll the preview to this block', onclick: () => ctx.locate() })
        : null;
    const raw = el('button', { className: 'small', textContent: 'Raw', title: 'Edit the YAML in the Raw view', onclick: () => ctx.showInText(target.line(ctx.getText())) });
    container.append(el('div', { className: 'w-bar' }, status, locate, raw), notice, form);

    let shownYaml = null;
    let renders = 0;
    let base = null;
    let own = {};
    let order = [];
    // The type the form was laid out for, and its descriptors then, so a changed schema lays it out again.
    let laidType;
    let laidDescription = 'null';
    const descriptionOf = typeId => JSON.stringify(describedFor(typeId) ?? null);

    function showNotice(parts) {
        const list = [].concat(parts).filter(Boolean);
        notice.hidden = !list.length;
        notice.replaceChildren(...list.map(part => (typeof part === 'string' ? part : el('button', {
            className: 'w-link', textContent: part.text, title: 'Open this block', onclick: () => ctx.openBlock(part.block),
        }))));
    }

    function showProblem(message) {
        status.textContent = '';
        showNotice(message);
        form.replaceChildren();
    }

    /** Writes `fields` (undefined removes them) when they changed; true when they did. */
    function write(fields) {
        const before = ctx.getText();
        const { data } = target.read(before);
        const current = data && isMapping(fieldsOf(data)) ? fieldsOf(data) : undefined;
        if (sameData(fields, current)) {
            return false;
        }
        shownYaml = target.write(before, fields);
        ctx.setText(shownYaml);
        return true;
    }

    /** Own fields to write: none at all, for an inheriting record left with none. */
    const ownToWrite = (fields, inherits) => (inherits && !Object.keys(fields).length ? undefined : fields);

    function rebuild(focusName) {
        shownYaml = null;
        render({ keepBase: true });
        if (focusName) {
            const control = form.querySelector(`[data-field="${CSS.escape(focusName)}"]`);
            (control?.matches('input, select') ? control : control?.querySelector('input'))?.focus();
        }
    }

    function rowElements(row, inherits) {
        const { name, descriptor } = row;
        const id = nextId();
        // A list or a raw value is a group, named by its label, which has no one input to focus.
        const isGroup = row.kind === 'list' || row.kind === 'raw';
        const label = el(isGroup ? 'span' : 'label', {
            className: row.kind === 'list' ? 'f-label f-label--list' : 'f-label', id: `${id}-label`, title: descriptor.title ? name : '',
        }, descriptor.title ?? name, needsValue(descriptor) ? el('span', { className: 'f-required', title: 'Required', textContent: ' *' }) : null);
        if (!isGroup) {
            label.htmlFor = id;
        }
        const problemsLine = el('div', { className: 'f-problem', id: `${id}-problems`, hidden: true, role: 'status' });
        // A date's description is its format, which the placeholder and the problems already say.
        const hint = descriptor.description && descriptor.kind !== 'date'
            ? el('div', { className: 'f-hint', id: `${id}-hint`, textContent: descriptor.description }) : null;
        const actions = el('span', { className: 'f-actions' });
        const original = row.value;

        const inheritedShown = inherits && !row.own && !isEmpty(row.inherited);
        const editable = !ctx.readOnly && !inheritedShown;

        function showProblems(current) {
            const problems = fieldProblems(current);
            problemsLine.textContent = problems.join('; ');
            problemsLine.hidden = !problems.length;
            if (!isGroup) {
                control.setAttribute('aria-invalid', String(problems.length > 0));
            }
        }

        /** Writes the field's new value (undefined: not written), without laying the form out again while typing. */
        function change(value) {
            own = withField(own, name, value, order);
            write(ownToWrite(own, inherits));
            const wasOwn = row.own;
            row.own = value !== undefined;
            row.value = value;
            showProblems(row);
            if ((control.tagName === 'INPUT' && control.type === 'text') || control.tagName === 'TEXTAREA') {
                describeEmpty(control, value, descriptor.kind);
            }
            if (row.own !== wasOwn) {
                actions.replaceChildren(...actionButtons());
            }
        }

        function actionButtons() {
            if (ctx.readOnly) {
                return [];
            }
            const button = (text, title, onclick) => el('button', { className: 'small', textContent: text, title, onclick });
            if (inherits && row.own) {
                return [button('Use inherited', `Remove this ${target.subject}’s own value, so it shows the one it inherits`, () => {
                    own = withField(own, name, undefined);
                    write(ownToWrite(own, inherits));
                    rebuild(name);
                })];
            }
            if (inheritedShown) {
                return [button('Override', `Give this ${target.subject} its own value, starting from the inherited one`, () => {
                    own = withField(own, name, row.inherited, order);
                    write(own);
                    rebuild(name);
                })];
            }
            if (row.own && descriptor.required && !inherits) {
                const reason = 'Required, and this block inherits from no block that could set it instead';
                const unavailable = button('Remove', reason, () => {});
                markUnavailable(unavailable, reason);
                return [unavailable];
            }
            if (row.own && !descriptor.unsetWhenEmpty) {
                return [button('Remove', 'Take this field out of the file, so it is not written at all', () => {
                    own = withField(own, name, undefined);
                    write(ownToWrite(own, inherits));
                    rebuild(row.listed ? name : undefined);
                })];
            }
            return [];
        }

        const shown = row.own ? row.value : row.inherited;
        let control;
        if (row.kind === 'raw') {
            control = el('span', { className: 'f-raw-value', role: 'group' },
                el('code', { className: 'f-raw', textContent: isEmpty(shown) ? '' : summary(shown) }),
                el('button', { className: 'small', textContent: 'Raw', title: 'This value has a shape the form cannot show; edit it in the Raw view',
                    onclick: () => ctx.showInText(fieldLine(ctx.getText(), target.line(ctx.getText()), name)) }));
            control.id = id;
        } else if (row.kind === 'list') {
            control = listControl({ id, items: shown ?? [], editable, descriptor, onChange: change });
        } else if (row.kind === 'toggle') {
            control = el('input', { type: 'checkbox', id, checked: shown === true });
            control.addEventListener('click', e => {
                if (!editable) {
                    e.preventDefault();
                }
            });
            control.addEventListener('change', () => change(control.checked));
        } else if (row.kind === 'choice') {
            const options = descriptor.options.map(String);
            const values = [...descriptor.options];
            if (!isEmpty(shown) && !descriptor.options.includes(shown)) {
                values.push(shown);
            }
            control = el('select', { id },
                el('option', { value: '', textContent: '' }),
                ...values.map((value, i) => el('option', {
                    value: String(i), textContent: i < options.length ? descriptor.optionLabels?.[i] ?? options[i] : `${value} (not a choice)`,
                })));
            const at = values.findIndex(value => value === shown);
            control.value = at < 0 ? '' : String(at);
            let chosen = control.value;
            control.addEventListener('change', () => {
                if (!editable) {
                    control.value = chosen;
                    return;
                }
                chosen = control.value;
                change(control.value === '' ? emptyValue(original, descriptor) : values[Number(control.value)]);
            });
        } else if (row.kind === 'note') {
            control = el('textarea', { id, value: displayValue(shown), readOnly: !editable, rows: 3 });
            describeEmpty(control, shown, descriptor.kind);
            control.addEventListener('input', () => change(valueFromInput(control.value, descriptor, original)));
        } else {
            control = el('input', { type: 'text', id, value: displayValue(shown), readOnly: !editable, spellcheck: descriptor.kind === 'text' });
            describeEmpty(control, shown, descriptor.kind);
            if (descriptor.numbers === 'only') {
                control.inputMode = descriptor.integer ? 'numeric' : 'decimal';
            }
            control.addEventListener('input', () => change(valueFromInput(control.value, descriptor, original)));
        }
        control.dataset.field = name;
        control.classList.add('f-input');
        if (isGroup) {
            control.setAttribute('aria-labelledby', label.id);
        }
        // Inherited or read-only toggles and choices stay focusable and readable, as inputs do when read-only.
        if (!editable && (row.kind === 'toggle' || row.kind === 'choice')) {
            control.setAttribute('aria-disabled', 'true');
        }
        control.setAttribute('aria-describedby', [hint?.id, problemsLine.id].filter(Boolean).join(' '));
        if (inheritedShown) {
            control.classList.add('f-inherited');
            control.title = 'Inherited';
        }
        actions.replaceChildren(...actionButtons());
        showProblems(row);
        return [label, control, actions, hint, problemsLine].filter(Boolean);
    }

    function addFieldRow(inherits) {
        const problem = el('span', { className: 'f-problem', id: nextId(), hidden: true, role: 'status' });
        const name = el('input', { type: 'text', className: 'f-new-name', placeholder: 'Field name', ariaLabel: 'New field name', spellcheck: false });
        name.setAttribute('aria-describedby', problem.id);
        const setProblem = text => {
            problem.textContent = text;
            problem.hidden = !text;
            name.setAttribute('aria-invalid', String(Boolean(text)));
        };
        const add = () => {
            const value = name.value.trim();
            if (!value) {
                return;
            }
            if (Object.hasOwn(own, value) || fieldNames.includes(value)) {
                setProblem(`${value} is already there`);
                return;
            }
            own = withField(own, value, null, order);
            write(ownToWrite(own, inherits));
            rebuild(value);
        };
        name.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                add();
            }
        });
        name.addEventListener('input', () => setProblem(''));
        return el('div', { className: 'f-add' }, name, el('button', { className: 'small', textContent: '+ Field', onclick: add }), problem);
    }

    let fieldNames = [];

    function lay(data, inheritedFrom) {
        const fields = fieldsOf(data);
        if (fields !== undefined && fields !== null && !isMapping(fields)) {
            showProblem('These fields are not a mapping of names to values, so the form cannot show them. Edit them in the Raw view.');
            return;
        }
        own = isMapping(fields) ? fields : {};
        const inherits = inheritedFrom !== undefined;
        const typeId = data.type ?? inheritedFrom?.type;
        const described = describedFor(typeId);
        laidType = typeId;
        laidDescription = descriptionOf(typeId);
        order = described?.fields.map(d => d.name) ?? [];
        const rows = fieldRows(described, own, inheritedFrom?.fields);
        fieldNames = rows.map(row => row.name);

        status.textContent = target.describe ? '' : [
            typeId ? ctx.typeName(typeId) : 'No type',
            described ? '' : typeId ? 'no schema, so every field is text' : '',
        ].filter(Boolean).join(' · ');
        showNotice([
            ...(inherits ? [`Fields this ${target.subject} does not set are inherited from “`, { block: inheritedFrom.id, text: inheritedFrom.title },
                target.subject === 'entry' ? '”. Values set here apply to this page only.' : '”.'] : []),
            ...(ctx.readOnly ? [`${inherits ? ' ' : ''}This is archived, so it is read-only until it is unarchived.`] : []),
        ]);

        const listed = rows.filter(row => row.listed);
        const others = rows.filter(row => !row.listed);
        const open = described?.open !== false;
        form.replaceChildren(
            ...listed.flatMap(row => rowElements(row, inherits)),
            ...(others.length || open ? [el('h4', { className: 'f-heading', textContent: described?.fields.length ? 'Other fields' : 'Fields' })] : []),
            ...others.flatMap(row => rowElements(row, inherits)),
            ...(open && !ctx.readOnly ? [addFieldRow(inherits)] : []),
        );
        if (!rows.length && ctx.readOnly) {
            form.append(el('p', { className: 'f-hint', textContent: 'No fields.' }));
        }
    }

    async function layInherited(data, renderId) {
        const id = parseLink(data.use);
        if (!base || base.id !== id) {
            showNotice('Loading the inherited fields…');
            const loaded = id ? await ctx.loadBlock(id) : null;
            if (renderId !== renders) {
                return;
            }
            base = loaded && { ...loaded, id };
        }
        if (!base) {
            lay(data, { id, title: id ?? String(data.use), type: undefined, fields: {} });
            showNotice(`The block this ${target.subject} uses cannot be found, so there are no inherited fields to show.`);
            return;
        }
        lay(data, base);
    }

    /**
     * Lays the form out again when the text changed elsewhere, or the type's
     * schema did; the block it inherits from is read again unless `keepBase`.
     */
    function render({ keepBase = false } = {}) {
        const text = ctx.getText();
        if (text === shownYaml && descriptionOf(laidType) === laidDescription) {
            return;
        }
        shownYaml = text;
        if (!keepBase) {
            base = null;
        }
        const renderId = ++renders;
        const { data, problem } = target.read(text);
        if (problem) {
            showProblem(problem);
            return;
        }
        if (!target.describe && data.use !== undefined && data.use !== null) {
            layInherited(data, renderId);
            return;
        }
        lay(data);
    }

    render();
    return { render };
}

/**
 * Mounts the Fields view of a page in `container`, in two parts that fold: This
 * page, the page's own details, and Entries, one entry's fields at a time, as
 * the page's Write view picks them. Each part lays the other out again when it
 * writes. `ctx` is as for mountForm, with the picker's (see mountPageWriter) and:
 *   isFoldOpen(name), setFoldOpen(name, open)   whether a part ('page', 'entries') is unfolded, kept by the app
 */
export function mountPageForm(container, ctx) {
    const parts = el('div', { className: 'f-parts' });
    container.append(parts);
    let pageView = null;
    let entriesView = null;

    const part = (name, title) => {
        const body = el('div', { className: 'f-part__body' });
        const details = el('details', { className: 'f-part', open: ctx.isFoldOpen(name) }, el('summary', { textContent: title }), body);
        details.addEventListener('toggle', () => ctx.setFoldOpen(name, details.open));
        parts.append(details);
        return body;
    };
    const pageBody = part('page', 'This page');
    const entriesBody = part('entries', 'Entries');

    pageView = mountForm(pageBody, { ...ctx, locate: undefined, setText: text => { ctx.setText(text); entriesView?.render(); } },
        { ...pageDetails, describe: () => ctx.pageDescriptors() });
    entriesView = mountEntryPicker(entriesBody, { ...ctx, setText: text => { ctx.setText(text); pageView.render(); } }, {
        view: 'Fields',
        pickerLabel: 'Entry whose fields to edit',
        emptyMessage: 'This page has no blocks with fields yet. Add some in the Build view.',
        stateOf: entryFieldsState,
        mountEntry: (pane, entryCtx, si, bi) => mountForm(pane, entryCtx, entryFields(si, bi)),
    });
    return {
        render() {
            pageView.render();
            entriesView.render();
        },
    };
}
