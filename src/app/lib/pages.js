// Page types. Each page has a `type`, which says what it is and how it is
// rendered; the storage layer does not look at it. Only `cv` exists so far. The shape of a page is fixed by the app, so its
// schema is built in, unlike block schemas, which users define.
import Ajv2020 from 'ajv/dist/2020.js';
import { formatAjvErrors } from './registry.js';

export const PAGE_TYPES = ['cv'];

const text = { type: ['string', 'null'] };

// `options.sort` of a section; see ./sort.js.
const SORT_KEY = {
    anyOf: [
        { type: 'string', minLength: 1, description: 'A meta field; "-Field" is descending.' },
        {
            type: 'object',
            required: ['by'],
            additionalProperties: false,
            properties: {
                by: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } }], description: 'A meta field, or several: the first that has a value.' },
                order: { enum: ['asc', 'desc'] },
                missing: { enum: ['first', 'last'], description: 'Where blocks without a value go. Default last.' },
            },
        },
    ],
};
const SORT_SCHEMA = {
    description: 'true or date (newest first, the default), oldest, false or none (as written), or a rule: a field, {by, order, missing}, or a list of them.',
    anyOf: [{ type: 'boolean' }, SORT_KEY, { type: 'array', minItems: 1, items: SORT_KEY }],
};

export const CV_PAGE_SCHEMA = {
    type: 'object',
    required: ['type', 'sections'],
    additionalProperties: false,
    properties: {
        type: { const: 'cv' },
        title: text,
        lang: { type: 'string', description: 'Language code, e.g. en or zh; defaults to the app\'s defaultLang.' },
        remarks: text,
        sections: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    title: text,
                    remarks: text,
                    options: {
                        type: 'object',
                        description: 'Used by the app (sort, compact, class) and by templates (anything else).',
                        properties: {
                            sort: SORT_SCHEMA,
                            compact: { type: 'boolean' },
                            class: { type: 'string' },
                        },
                    },
                    blocks: { type: 'array', items: { type: 'object' } },
                },
            },
        },
        references: { type: 'object', additionalProperties: { type: 'object' } },
        options: {
            type: 'object',
            description: 'Page parameters for the app (theme) and for templates (anything else).',
            properties: {
                theme: { type: 'string' },
            },
        },
        settings: {
            type: 'object',
            description: 'How the app treats the page; not page content.',
            additionalProperties: false,
            properties: {
                hiddenMeta: { type: 'array', items: { type: 'string' } },
                hiddenTypes: { type: 'array', items: { type: 'string' } },
            },
        },
    },
};

const validateCv = new Ajv2020({ allErrors: true, strict: false }).compile(CV_PAGE_SCHEMA);

/** Problems with a CV page's shape, as readable strings. */
export function checkCvPage(data) {
    if (validateCv(data)) {
        return [];
    }
    return validateCv.errors.map(e => (e.keyword === 'additionalProperties'
        ? `${e.instancePath || '/'}: unknown key "${e.params.additionalProperty}"`
        : formatAjvErrors([e])[0]));
}
