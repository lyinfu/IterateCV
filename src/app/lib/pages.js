// Page types. Each page has a `type`, which says what it is and how it is
// rendered; the storage layer does not look at it. A page type is a
// definition, like a block type (see ./registry.js): its schema.json checks the
// keys it adds, such as a CV's `sections`, and `fields` when its pages have
// them. The keys every page shares are checked here.

/** The page type of a page that names none, and of block previews. */
export const DEFAULT_PAGE_TYPE = '_cv';

/** Page types as pages and themes named them before the app published its own; format 3 renames them. */
export const LEGACY_PAGE_TYPES = Object.freeze({ cv: '_cv' });

/** The page type a page's `type` (or a theme's `pageType`) names, legacy names followed. */
export const pageTypeId = type => (Object.hasOwn(LEGACY_PAGE_TYPES, type) ? LEGACY_PAGE_TYPES[type] : type);

const text = { type: ['string', 'null'] };

// Kept by the app on every record; written once when the record is created.
export const METADATA_SCHEMA = {
    type: 'object',
    properties: {
        created: { type: 'string', description: 'When the record was created: an ISO 8601 time in UTC, e.g. 2026-12-24T16:41:39.295Z.' },
        archived: { type: 'string', description: 'When the record was archived, as created is written; absent while it is active.' },
    },
};

/** The schema of the keys every page of type `id` has, and of the names of the keys the type adds. */
function sharedPageSchema(id, addedKeys) {
    const names = [id, ...Object.keys(LEGACY_PAGE_TYPES).filter(legacy => LEGACY_PAGE_TYPES[legacy] === id)];
    return {
        type: 'object',
        required: ['type'],
        additionalProperties: false,
        properties: {
            ...Object.fromEntries(addedKeys.map(key => [key, true])),
            type: { enum: names },
            title: text,
            lang: { type: 'string', description: 'Language code, e.g. en or zh; defaults to the app\'s defaultLang.' },
            remarks: text,
            references: { type: 'object', additionalProperties: { type: 'object' } },
            fields: { type: 'object', description: 'The page\'s own content, checked by its page type; how the page renders goes in options.' },
            metadata: METADATA_SCHEMA,
            options: {
                type: 'object',
                description: 'How the page renders: the theme for the app, anything else for templates.',
                properties: {
                    theme: { type: 'string' },
                },
            },
            settings: {
                type: 'object',
                description: 'How the app treats the page; not page content.',
                additionalProperties: false,
                properties: {
                    hiddenFields: { type: 'array', items: { type: 'string' } },
                    hiddenTypes: { type: 'array', items: { type: 'string' } },
                },
            },
        },
    };
}

const problemsOf = errors => (errors ?? []).map(e => (e.keyword === 'additionalProperties'
    ? `${e.instancePath || '/'}: unknown key "${e.params.additionalProperty}"`
    : `${e.instancePath || '/'} ${e.message}`));

/**
 * A check of pages of type `id` against the shared keys and `schema`, the
 * type's own (or null): a function from a page's data to its problems, as
 * readable strings. Throws when `schema` does not compile.
 */
export function pageCheck(ajv, id, schema) {
    const shared = ajv.compile(sharedPageSchema(id, Object.keys(schema?.properties ?? {}).filter(key => key !== 'fields')));
    const own = schema ? ajv.compile(schema) : null;
    return data => [
        ...(shared(data) ? [] : problemsOf(shared.errors)),
        ...(!own || own(data) ? [] : problemsOf(own.errors)),
    ];
}
