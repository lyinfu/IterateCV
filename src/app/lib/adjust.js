// A page's own sizes, `options.icv.adjust`: they override the --icv-* custom
// properties of the theme contract's base part (see docs/themes.md), and the
// margin also overrides @page. Values are checked here before they reach the
// page's CSS. Shared by the server and the browser, so it has no imports.

const LENGTH = '\\d+(\\.\\d+)?(mm|cm|in|pt|pc|px|em|rem)';
const length = { type: 'string', pattern: `^${LENGTH}$` };

const SIZES = {
    fontSize: { property: '--icv-font-size', schema: { ...length, description: 'The base font size, e.g. 9.5pt.' } },
    lineHeight: { property: '--icv-line-height', schema: { type: 'number', exclusiveMinimum: 0, description: 'The line height, e.g. 1.2.' } },
    margin: { property: '--icv-page-margin', schema: { type: 'string', pattern: `^${LENGTH}( ${LENGTH}){0,3}$`, description: 'The page margins, as CSS margin, e.g. 11mm 13mm.' } },
    sectionGap: { property: '--icv-section-gap', schema: { ...length, description: 'The space before a section, e.g. 3.5mm.' } },
    blockGap: { property: '--icv-block-gap', schema: { ...length, description: 'The space after a block, e.g. 1.8mm.' } },
};

export const ADJUST_SCHEMA = {
    type: ['object', 'null'],
    description: "The page's own sizes, overriding the theme's.",
    additionalProperties: false,
    properties: {
        fitPages: { type: 'integer', minimum: 1, description: 'The number of pages Shrink to N pages aims for.' },
        ...Object.fromEntries(Object.entries(SIZES).map(([key, { schema }]) => [key, schema])),
    },
};

/** The custom property each size sets, by key. */
export const SIZE_PROPERTIES = Object.fromEntries(Object.entries(SIZES).map(([key, { property }]) => [key, property]));

/** Whether `value` is one a page can give the size `key`: a plain length, or for lineHeight a number. */
export const isPlainSize = (key, value) => {
    const { schema } = SIZES[key];
    if (schema.type === 'number') {
        return typeof value === 'number' && value > 0;
    }
    return typeof value === 'string' && new RegExp(schema.pattern).test(value);
};

/** The sizes of `adjust` that can be used, by key; the page check reports the others. */
export function adjustedSizes(adjust) {
    if (!adjust || typeof adjust !== 'object') {
        return {};
    }
    return Object.fromEntries(Object.keys(SIZES)
        .filter(key => adjust[key] !== undefined && isPlainSize(key, adjust[key]))
        .map(key => [key, adjust[key]]));
}

/** The CSS that applies `adjust` after the theme's, or '' when it sets nothing. */
export function adjustCss(adjust) {
    const sizes = adjustedSizes(adjust);
    const declarations = Object.entries(sizes).map(([key, value]) => `${SIZES[key].property}: ${value};`);
    if (!declarations.length) {
        return '';
    }
    const page = sizes.margin ? `\n@page { margin: ${sizes.margin}; }` : '';
    return `/* The page's own sizes (options.icv.adjust) */\n:root { ${declarations.join(' ')} }${page}`;
}
