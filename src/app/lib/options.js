// Options: how a page renders. The keys the app reads go under `options.icv`;
// every other key is for the theme and its templates. An option is looked up
// in its own scope first, then in its parent's:
//
//   section → page → defaults (the theme's, then the page type's)
//
// - A key that is present is a hit, even when empty; only an absent key is
//   looked up in the parent scope. Keys under `icv` are looked up one by one,
//   as the other keys are.
// - A value replaces the parent's whole: lists and mappings are not merged.
// - A scope passes every option down, except the keys its definitions mark
//   local: the page type's `localOptions` (keys under `icv`) and the theme's
//   (keys of its own), and `adjust`, the sizes of the whole page (see
//   ./adjust.js). Defaults apply in every scope.
//
// Shared by the server and the browser.

export const APP_KEY = 'icv';

/** Keys under `icv` that only a page has, whatever its type. */
const PAGE_ONLY = ['adjust'];

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `options` as a mapping whose `icv` is a mapping; anything else counts as none. */
function normalized(options) {
    if (!isMapping(options)) {
        return { [APP_KEY]: {} };
    }
    return { ...options, [APP_KEY]: isMapping(options[APP_KEY]) ? options[APP_KEY] : {} };
}

/** The options of `scopes` (outermost first), each key taken from the innermost scope that has it. */
export function layered(...scopes) {
    const all = scopes.map(normalized);
    return Object.assign({}, ...all, { [APP_KEY]: Object.assign({}, ...all.map(o => o[APP_KEY])) });
}

/** What a scope with `options` in effect passes down: all but the `local` keys, {app: [icv keys], own: [keys]}. */
export function passedDown(options, local = {}) {
    const out = normalized(options);
    const app = { ...out[APP_KEY] };
    for (const key of local.app ?? []) {
        delete app[key];
    }
    for (const key of local.own ?? []) {
        delete out[key];
    }
    return { ...out, [APP_KEY]: app };
}

/**
 * The options in effect in a page and in each of its sections, from the
 * page's data and its definitions: `defaults` as layered() gives them, and
 * `local` as passedDown() takes it.
 */
export function pageOptions(page, { defaults = {}, local = {} } = {}) {
    const inPage = layered(defaults, page?.options);
    const inherited = passedDown(inPage, { ...local, app: [...(local.app ?? []), ...PAGE_ONLY] });
    return {
        page: inPage,
        section: section => layered(defaults, inherited, section?.options),
    };
}

/** The theme a page names, else the page type's default; undefined when neither does. */
export function themeOf(page, pageTypeOptions) {
    return normalized(page?.options)[APP_KEY].theme ?? normalized(pageTypeOptions)[APP_KEY].theme;
}
