// What a block type's schema says about each of its fields, in the form the
// Fields view needs: a flat list of descriptors, with every $ref followed, so
// the browser never reads JSON Schema itself. No imports: the app loads this
// file in the browser too, as /field-schema.js, for PARTIAL_DATE and isPlainNumber.
//
//   { name, kind, required, nullable, title?, description?, numbers?, integer?, options?,
//     pattern?, minLength?, maxLength?, minimum?, maximum?, exclusiveMinimum?, exclusiveMaximum?, multipleOf? }
//
// `numbers` says whether a text field (or a list's items) takes numbers:
// "only", or "also" besides text; left out when it takes only text. `integer`:
// its numbers are whole.
//
// kind is how the field is edited:
//   text    a single line: string, number or both
//   date    a partial date, from `"format": "partial-date"`
//   choice  one of `options`, from `enum` or `const`
//   toggle  a boolean
//   list    an array of text, one input per item
//   raw     anything else, left to the Raw view

export const PARTIAL_DATE = /^\d{4}(-\d{1,2}(-\d{1,2})?)?$/;
export const PARTIAL_DATE_FORMAT = 'partial-date';

/**
 * Whether text is a plain number: written exactly as the number prints (56,
 * -3, 1.5), so reading it loses nothing. Text YAML would also read as a number
 * but change (007, 1.50, 1e3, 0x10, too many digits) is not.
 */
export function isPlainNumber(text) {
    return typeof text === 'string' && /^-?\d+(\.\d+)?$/.test(text) && String(Number(text)) === text;
}

const SCALAR_TYPES = new Set(['string', 'number', 'integer']);
const TEXT_CONSTRAINTS = ['pattern', 'minLength', 'maxLength'];
const NUMBER_CONSTRAINTS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'];
const MAX_DEPTH = 32;

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The schema a $ref names, from `base` (the schema holding it) or a schema Ajv knows by $id; null when it names none. */
function follow(ref, base, ajv) {
    const [id, pointer = ''] = ref.split('#');
    const document = id ? ajv.getSchema(id)?.schema : base;
    if (!isMapping(document)) {
        return null;
    }
    let node = document;
    for (const part of pointer.split('/').slice(1)) {
        node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    }
    return isMapping(node) ? { node, base: document } : null;
}

/** A field's schema reduced to what the view needs: {types, nullable, unknown, …annotations}. */
function reduce(schema, base, ajv, depth = 0) {
    if (!isMapping(schema) || depth > MAX_DEPTH) {
        return { types: new Set(), nullable: false, unknown: true };
    }
    const parts = [];
    if (typeof schema.$ref === 'string') {
        const target = follow(schema.$ref, base, ajv);
        parts.push(target ? reduce(target.node, target.base, ajv, depth + 1) : { types: new Set(), nullable: false, unknown: true });
    }
    const branches = schema.anyOf ?? schema.oneOf;
    if (Array.isArray(branches)) {
        parts.push(union(branches.map(branch => reduce(branch, base, ajv, depth + 1))));
    }
    // A $ref beside anyOf narrows it; that is more than the view follows.
    const result = parts.length === 1 ? { ...parts[0], types: new Set(parts[0].types) }
        : { types: new Set(), nullable: false, unknown: parts.length > 1 };
    if (schema.type !== undefined) {
        const types = [].concat(schema.type);
        result.nullable = result.nullable || types.includes('null');
        result.types = new Set(types.filter(type => type !== 'null'));
    }
    const options = schema.enum ?? (schema.const !== undefined ? [schema.const] : undefined);
    if (Array.isArray(options)) {
        result.nullable = result.nullable || options.includes(null);
        result.options = options.filter(option => option !== null);
    }
    for (const key of ['title', 'description', 'format', ...TEXT_CONSTRAINTS, ...NUMBER_CONSTRAINTS]) {
        if (schema[key] !== undefined) {
            result[key] = schema[key];
        }
    }
    if (isMapping(schema.items)) {
        result.items = reduce(schema.items, base, ajv, depth + 1);
    } else if (schema.items !== undefined) {
        result.unknown = true;
    }
    if (schema.prefixItems !== undefined || schema.properties !== undefined || schema.allOf !== undefined) {
        result.unknown = true;
    }
    return result;
}

/**
 * Branches of anyOf or oneOf: null branches make it nullable; one other branch
 * is taken as it is, several only when they are plain scalars; a branch that
 * takes anything makes the union take anything.
 */
function union(branches) {
    const nullOnly = branch => !branch.unknown && branch.nullable && !branch.types.size && !branch.options?.length;
    const takesAnything = branch => !branch.unknown && !branch.types.size && !branch.options && !branch.format;
    const nullable = branches.some(branch => branch.nullable);
    const others = branches.filter(branch => !nullOnly(branch));
    if (others.length === 1) {
        return { ...others[0], nullable };
    }
    if (others.some(takesAnything)) {
        return { types: new Set(), nullable, unknown: false };
    }
    const plain = others.every(branch => !branch.unknown && !branch.options && !branch.format && [...branch.types].every(type => SCALAR_TYPES.has(type)));
    return plain
        ? { types: new Set(others.flatMap(branch => [...branch.types])), nullable, unknown: false }
        : { types: new Set(), nullable, unknown: true };
}

/** Whether types take numbers: "only", "also" besides text (no types at all take anything), or undefined. */
function numbersOf(types) {
    if (!types.size) {
        return 'also';
    }
    if (!types.has('number') && !types.has('integer')) {
        return undefined;
    }
    return types.has('string') ? 'also' : 'only';
}

function kindOf({ types, unknown, options, format, items }) {
    if (unknown) {
        return 'raw';
    }
    if (types.size === 1 && types.has('array')) {
        return items && !items.nullable && kindOf(items) === 'text' ? 'list' : 'raw';
    }
    if (options) {
        return 'choice';
    }
    if (format === PARTIAL_DATE_FORMAT && (!types.size || (types.size === 1 && types.has('string')))) {
        return 'date';
    }
    if (types.size === 1 && types.has('boolean')) {
        return 'toggle';
    }
    if ([...types].every(type => SCALAR_TYPES.has(type))) {
        return 'text';
    }
    return 'raw';
}

function describe(name, schema, required, base, ajv) {
    const reduced = reduce(schema, base, ajv);
    const kind = kindOf(reduced);
    const descriptor = { name, kind, required, nullable: reduced.nullable };
    for (const key of ['title', 'description']) {
        if (typeof reduced[key] === 'string') {
            descriptor[key] = reduced[key];
        }
    }
    const types = kind === 'list' ? reduced.items.types : reduced.types;
    const numbers = kind === 'text' || kind === 'list' ? numbersOf(types) : undefined;
    if (numbers) {
        descriptor.numbers = numbers;
    }
    if (numbers && types.has('integer') && !types.has('number')) {
        descriptor.integer = true;
    }
    if (kind === 'choice') {
        descriptor.options = reduced.options;
    }
    const constraints = [
        ...(kind === 'text' || kind === 'date' ? TEXT_CONSTRAINTS : []),
        ...(kind === 'text' && numbers ? NUMBER_CONSTRAINTS : []),
    ];
    for (const key of constraints) {
        if (reduced[key] !== undefined) {
            descriptor[key] = reduced[key];
        }
    }
    return descriptor;
}

/**
 * The fields a block type's schema describes, in the order it lists them:
 * {fields: [descriptor], open}, where `open` says whether fields it does not
 * list are allowed. Null when the type has no schema.
 */
export function describeFields(schema, ajv) {
    if (!isMapping(schema)) {
        return null;
    }
    let fields = schema.properties?.fields;
    let base = schema;
    for (let depth = 0; isMapping(fields) && typeof fields.$ref === 'string' && depth < MAX_DEPTH; depth++) {
        const target = follow(fields.$ref, base, ajv);
        if (!target) {
            break;
        }
        ({ node: fields, base } = target);
    }
    if (!isMapping(fields) || !isMapping(fields.properties)) {
        return { fields: [], open: fields?.additionalProperties !== false };
    }
    const required = new Set(Array.isArray(fields.required) ? fields.required : []);
    return {
        fields: Object.entries(fields.properties).map(([name, field]) => describe(name, field, required.has(name), base, ajv)),
        open: fields.additionalProperties !== false,
    };
}

// ---------- reading values as the schema types them
//
// YAML guesses types from how a value is written: `Year: 2020` is a number
// unless it is quoted. Schemas say what a field is instead, and values are
// read that way for checks and templates; the file is not changed.

const isText = value => typeof value === 'string';
const isScalar = value => typeof value === 'number' || typeof value === 'boolean';

/** A value as its descriptor types it: text in a field of text, a plain number in a field of numbers. Empty values stay as written. */
function typedValue(value, descriptor) {
    if (value === undefined || value === null || value === '') {
        return value;
    }
    switch (descriptor.kind) {
        case 'text':
            if (!descriptor.numbers) {
                return isScalar(value) ? String(value) : value;
            }
            return descriptor.numbers === 'only' && isPlainNumber(value) ? Number(value) : value;
        case 'date':
            return typeof value === 'number' ? String(value) : value;
        case 'choice':
            if (descriptor.options.includes(value) || !(isText(value) || isScalar(value))) {
                return value;
            }
            return descriptor.options.find(option => String(option) === String(value)) ?? value;
        case 'list':
            return Array.isArray(value) ? value.map(item => typedValue(item, { kind: 'text', numbers: descriptor.numbers })) : value;
        default:
            return value;
    }
}

/** `fields` with each field its type's schema describes read as the schema types it; others as written. */
export function typedFields(fields, described) {
    if (!isMapping(fields) || !described?.fields.length) {
        return fields;
    }
    const typed = { ...fields };
    for (const descriptor of described.fields) {
        if (Object.hasOwn(typed, descriptor.name)) {
            typed[descriptor.name] = typedValue(typed[descriptor.name], descriptor);
        }
    }
    return typed;
}

/** `content` with its items read as text, as Markdown is: `- 2020` is "2020". */
export function typedContent(content) {
    if (!Array.isArray(content)) {
        return content;
    }
    const asText = item => (isScalar(item) ? String(item) : item);
    return content.map(item => (isMapping(item)
        ? Object.fromEntries(Object.entries(item).map(([heading, items]) => [heading, Array.isArray(items) ? items.map(asText) : items]))
        : asText(item)));
}
