// The Fields view: the `fields` of a block, or of one page entry, as a form
// laid out from its type's schema (described by lib/field-schema.js). Like
// the Write view, it works on the editor's text: a change rewrites only
// `fields`, and only when a value changed, so Save, Revert and the preview
// work as for typing.
//
// In a variant, or an entry that uses a block, each field is in one of three
// states: inherited (not written here), its own value, or its own empty value,
// which overrides the inherited one with nothing.
import { dumpYaml, parseLink } from '/builder.js';
import { PARTIAL_DATE } from '/field-schema.js';
import { locate } from '/section-lines.js';
import { spliceTopLevelKey } from '/top-level-key.js';
import { el, mountEntryPicker, readEntry, readYaml, withEntryKey } from '/writer.js';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEmpty = v => v === undefined || v === null || v === '';
const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- writing fields

/** The YAML lines of `fields`, or none to remove the key; an empty value is written `Name:`, as overrides usually are. */
export function fieldsLines(fields) {
    if (fields === undefined) {
        return [];
    }
    const entries = Object.entries(fields);
    if (!entries.length) {
        return ['fields: {}'];
    }
    const lines = entries.flatMap(([name, value]) => {
        const dumped = dumpYaml({ [name]: value }).replace(/\s+$/, '').split('\n');
        return value === null ? dumped.map(line => line.replace(/: null$/, ':')) : dumped;
    });
    return ['fields:', ...lines.map(line => `  ${line}`)];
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

/** What an emptied input or choice writes: back to not written for a field that was not, else null. */
const emptyValue = original => (original === undefined ? undefined : null);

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
 * Whether text is a plain number: written exactly as the number prints (56,
 * -3, 1.5), so reading it loses nothing. Text the Raw view would also read as
 * a number but change (007, 1.50, 1e3, 0x10, too many digits) is not.
 */
export function isPlainNumber(text) {
    return /^-?\d+(\.\d+)?$/.test(text) && String(Number(text)) === text;
}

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
        return emptyValue(original);
    }
    return descriptor.numbers && isPlainNumber(text) ? Number(text) : text;
}

// ---------- targets: where the fields are kept
//
// As in the Write view, a target reads the editor's text as {data} (the
// mapping holding `fields`) or {problem}, writes `fields` back (undefined
// removes it), and gives the line to show in the Raw view.

/** A block's own fields: the `fields` key of its YAML. */
export const blockFields = {
    subject: 'variant',
    read: text => readYaml(text, 'Fields'),
    write: (text, fields) => spliceTopLevelKey(text, 'fields', fieldsLines(fields), { before: ['content', 'metadata'] }),
    line: text => text.split('\n').findIndex(line => /^fields\s*:/.test(line)),
};

/** The fields of a page's `sections[si].blocks[bi]`, which override those of the block it uses for this page only. */
export function entryFields(si, bi) {
    return {
        subject: 'entry',
        read: text => readEntry(text, si, bi, { shown: 'fields', view: 'Fields' }),
        write: (text, fields) => withEntryKey(text, si, bi, 'fields', fields, fieldsLines(fields), { before: ['content'] }),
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

/** What is wrong with a value of a field that takes numbers, as its schema says. */
function numberProblems(descriptor, value) {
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
    const itemDescriptor = { kind: 'text', nullable: false, numbers: descriptor.numbers };
    let current = [...items];

    function lay(focusAt) {
        const rows = current.map((item, i) => {
            const input = el('input', { type: 'text', value: displayValue(item), readOnly: !editable, ariaLabel: `${descriptor.title ?? descriptor.name}, item ${i + 1}` });
            input.addEventListener('input', () => {
                current = current.with(i, valueFromInput(input.value, itemDescriptor, items[i]));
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
 */
export function mountFields(container, ctx, target = blockFields) {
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
    const descriptionOf = typeId => JSON.stringify((typeId ? ctx.typeFields(typeId) : null) ?? null);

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
        const current = isMapping(data?.fields) ? data.fields : undefined;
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
        const label = el('label', { className: row.kind === 'list' ? 'f-label f-label--list' : 'f-label', htmlFor: id, title: descriptor.title ? name : '' },
            descriptor.title ?? name, needsValue(descriptor) ? el('span', { className: 'f-required', title: 'Required', textContent: ' *' }) : null);
        const problemsLine = el('div', { className: 'f-problem', hidden: true, role: 'status' });
        // A date's description is its format, which the placeholder and the problems already say.
        const hint = descriptor.description && descriptor.kind !== 'date' ? el('div', { className: 'f-hint', textContent: descriptor.description }) : null;
        const actions = el('span', { className: 'f-actions' });
        const original = row.value;

        const inheritedShown = inherits && !row.own && !isEmpty(row.inherited);
        const editable = !ctx.readOnly && !inheritedShown;

        function showProblems(current) {
            const problems = fieldProblems(current);
            problemsLine.textContent = problems.join('; ');
            problemsLine.hidden = !problems.length;
        }

        /** Writes the field's new value (undefined: not written), without laying the form out again while typing. */
        function change(value) {
            own = withField(own, name, value, order);
            write(ownToWrite(own, inherits));
            const wasOwn = row.own;
            row.own = value !== undefined;
            row.value = value;
            showProblems(row);
            if (control.tagName === 'INPUT' && control.type === 'text') {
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
            if (row.own) {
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
            control = el('span', { className: 'f-raw-value' },
                el('code', { className: 'f-raw', textContent: isEmpty(shown) ? '' : summary(shown) }),
                el('button', { className: 'small', textContent: 'Raw', title: 'This value has a shape the form cannot show; edit it in the Raw view',
                    onclick: () => ctx.showInText(fieldLine(ctx.getText(), target.line(ctx.getText()), name)) }));
            control.id = id;
        } else if (row.kind === 'list') {
            control = listControl({ id, items: shown ?? [], editable, descriptor, onChange: change });
        } else if (row.kind === 'toggle') {
            control = el('input', { type: 'checkbox', id, checked: shown === true, disabled: !editable });
            control.addEventListener('change', () => change(control.checked));
        } else if (row.kind === 'choice') {
            const options = descriptor.options.map(String);
            const values = [...descriptor.options];
            if (!isEmpty(shown) && !descriptor.options.includes(shown)) {
                values.push(shown);
            }
            control = el('select', { id, disabled: !editable },
                el('option', { value: '', textContent: '' }),
                ...values.map((value, i) => el('option', { value: String(i), textContent: i < options.length ? options[i] : `${value} (not a choice)` })));
            const at = values.findIndex(value => value === shown);
            control.value = at < 0 ? '' : String(at);
            control.addEventListener('change', () => change(control.value === '' ? emptyValue(original) : values[Number(control.value)]));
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
        if (inheritedShown) {
            control.classList.add('f-inherited');
            control.title = 'Inherited';
        }
        actions.replaceChildren(...actionButtons());
        showProblems(row);
        return [label, control, actions, hint, problemsLine].filter(Boolean);
    }

    function addFieldRow(inherits) {
        const name = el('input', { type: 'text', className: 'f-new-name', placeholder: 'Field name', ariaLabel: 'New field name', spellcheck: false });
        const problem = el('span', { className: 'f-problem', hidden: true });
        const add = () => {
            const value = name.value.trim();
            if (!value) {
                return;
            }
            if (Object.hasOwn(own, value) || fieldNames.includes(value)) {
                problem.textContent = `${value} is already there`;
                problem.hidden = false;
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
        name.addEventListener('input', () => { problem.hidden = true; });
        return el('div', { className: 'f-add' }, name, el('button', { className: 'small', textContent: '+ Field', onclick: add }), problem);
    }

    let fieldNames = [];

    function lay(data, inheritedFrom) {
        if (data.fields !== undefined && data.fields !== null && !isMapping(data.fields)) {
            showProblem('These fields are not a mapping of names to values, so the form cannot show them. Edit them in the Raw view.');
            return;
        }
        own = isMapping(data.fields) ? data.fields : {};
        const inherits = inheritedFrom !== undefined;
        const typeId = data.type ?? inheritedFrom?.type;
        const described = typeId ? ctx.typeFields(typeId) : null;
        laidType = typeId;
        laidDescription = descriptionOf(typeId);
        order = described?.fields.map(d => d.name) ?? [];
        const rows = fieldRows(described, own, inheritedFrom?.fields);
        fieldNames = rows.map(row => row.name);

        status.textContent = [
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
        if (data.use !== undefined && data.use !== null) {
            layInherited(data, renderId);
            return;
        }
        lay(data);
    }

    render();
    return { render };
}

/** Mounts the Fields view of a page in `container`: one entry's fields at a time, as the page's Write view picks them. */
export function mountPageFields(container, ctx) {
    return mountEntryPicker(container, ctx, {
        view: 'Fields',
        pickerLabel: 'Entry whose fields to edit',
        emptyMessage: 'This page has no blocks with fields yet. Add some in the Build view.',
        stateOf: entryFieldsState,
        mountEntry: (pane, entryCtx, si, bi) => mountFields(pane, entryCtx, entryFields(si, bi)),
    });
}
