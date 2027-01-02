// Block types, themes and templates. They come from two places: the app's own
// in `src/app/definitions` (none are published yet), all named with a leading
// "_", and the database's in `<root>/definitions`, which may not use such
// names, so the app's can never clash with them. Both are laid out the same way:
//
//   blocks/<type>/template.njk     required: renders one block to HTML
//   blocks/<type>/schema.json      optional: JSON Schema for a resolved block; its fields shape the Fields view
//   blocks/<type>/type.yml         optional: name, description, labels, skeleton, roles (see ./roles.js)
//   pages/<type>/type.yml          required: a page type's name, description, skeleton, options, localOptions,
//                                  and optionally the theme contract it defines
//   pages/<type>/schema.json       optional: JSON Schema for the keys its pages add (see ./pages.js)
//   themes/<theme>/theme.yml       required: name, description, and the files below
//     extends: <theme>             optional: take what is left out from that theme
//     pageType: _cv                the type of page it lays out; _cv when left out
//     contract: 1                  optional: the version of its page type's contract it follows
//     options, localOptions        optional: its default options, and its own keys a scope keeps (see ./options.js)
//     layout: layout.njk           the page's HTML (Nunjucks)
//     style: style.css             the page's CSS, after the CSS of the theme it extends
//     templates: {<type>: file.njk}  optional: this theme's own template for a block type
//   schemas/*.json                 shared schemas, referenced by their $id
//   locale.yml                     labels shared by all types, per language; the database's win
//   *.njk                          anything templates import or include
// Theme paths are relative to the theme's directory and must stay inside the
// folder it comes from: the database (so `blob/` works), or the app's definitions.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import nunjucks from 'nunjucks';
import { parseYaml } from './record.js';
import { isSafeName } from './ids.js';
import { installFilters } from './filters.js';
import { describeFields, PARTIAL_DATE, PARTIAL_DATE_FORMAT, typedContent, typedFields } from './field-schema.js';
import { parseRoles, rolesLookup } from './roles.js';
import { DEFAULT_PAGE_TYPE, pageCheck } from './pages.js';
import { APP_KEY, layered } from './options.js';

export const DEFINITIONS_DIR = 'definitions';
export const BUILT_IN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', DEFINITIONS_DIR);

/** The newest theme contract the app knows: version 1 is the base part, the --icv-* sizes (docs/themes.md). */
export const THEME_CONTRACT = 1;

/** Names the app keeps for its own block types, themes, schemas and templates. */
export const isBuiltInName = name => String(name).startsWith('_');

/** Used only when a page names a theme that does not exist. */
export const FALLBACK_LAYOUT = `<!doctype html>
<html lang="{{ lang }}">
<head>
<meta charset="utf-8">
<title>{{ page.title or page.id }}</title>
<style>{{ baseCss | safe }}</style>
<style>{{ style | safe }}</style>
</head>
<body class="cv theme-{{ theme.id }}">
<main class="cv-page">
{% for section in sections %}
<section class="{{ section.classes }}">
{% if section.title %}<h2 class="cv-section__title">{{ section.title }}</h2>{% endif %}
{% for block in section.blocks %}{{ block.html | safe }}
{% endfor %}
</section>
{% endfor %}
</main>
</body>
</html>
`;

export const BASE_CSS = `.cv-error{border:2px dashed #c00;color:#c00;padding:.5em;margin:.5em 0;font:12px/1.4 monospace;white-space:pre-wrap}`;

async function readOptional(file, parse = x => x) {
    try {
        return parse(await fsp.readFile(file, 'utf8'));
    } catch (e) {
        if (e.code === 'ENOENT') {
            return undefined;
        }
        throw new Error(`${file}: ${e.message}`);
    }
}

async function entries(dir, isWanted) {
    try {
        return (await fsp.readdir(dir, { withFileTypes: true }))
            .filter(e => isWanted(e) && isSafeName(e.name))
            .map(e => e.name)
            .sort();
    } catch (e) {
        if (e.code === 'ENOENT') {
            return [];
        }
        throw e;
    }
}

const subdirs = dir => entries(dir, e => e.isDirectory());

/** Compiles now, so syntax errors show when definitions load rather than at the first render. */
function compile(source, env, file) {
    return new nunjucks.Template(source, env, file, true);
}

export function formatAjvErrors(errors) {
    return (errors ?? []).map(e => `${e.instancePath || '/'} ${e.message}`);
}

/**
 * The places definitions come from, the app's first. `prefix` starts their
 * messages; `owns` says which names each may use; `limit` is where theme
 * paths must stay.
 */
function sourcesOf(root, builtIn) {
    const dbRoot = path.resolve(root);
    return [
        { dir: path.resolve(builtIn), prefix: 'app: ', builtIn: true, owns: isBuiltInName, limit: path.resolve(builtIn) },
        { dir: path.join(dbRoot, DEFINITIONS_DIR), prefix: '', builtIn: false, owns: name => !isBuiltInName(name), limit: dbRoot },
    ];
}

/** Names of a source's entries, reporting the ones it may not use. */
async function ownNames(source, names, where, errors) {
    return (await names).filter(name => {
        if (source.owns(name)) {
            return true;
        }
        errors.push(source.builtIn
            ? `${source.prefix}${where}/${name}: the app's own names start with "_"`
            : `${where}/${name}: names starting with "_" are kept for the app's own; rename it`);
        return false;
    });
}

async function loadSchemas(sources, ajv, errors) {
    for (const source of sources) {
        const dir = path.join(source.dir, 'schemas');
        for (const file of await entries(dir, e => e.isFile() && e.name.endsWith('.json'))) {
            try {
                const schema = JSON.parse(await fsp.readFile(path.join(dir, file), 'utf8'));
                const id = schema.$id ?? file;
                if (!source.owns(id)) {
                    throw new Error(source.builtIn ? 'the app\'s own $id must start with "_"' : `$id "${id}" starts with "_", which is kept for the app's own`);
                }
                ajv.addSchema(schema, id);
            } catch (e) {
                errors.push(`${source.prefix}schemas/${file}: ${e.message}`);
            }
        }
    }
}

async function loadLabels(sources, errors) {
    const labels = {};
    for (const source of sources) {
        const own = (await readOptional(path.join(source.dir, 'locale.yml'), parseYaml).catch(e => {
            errors.push(`${source.prefix}${e.message}`);
        })) ?? {};
        for (const [lang, values] of Object.entries(own)) {
            labels[lang] = { ...(labels[lang] ?? {}), ...values };
        }
    }
    return labels;
}

async function loadTypes(sources, env, ajv, errors) {
    const types = new Map();
    for (const source of sources) {
        const blocksDir = path.join(source.dir, 'blocks');
        for (const id of await ownNames(source, subdirs(blocksDir), 'blocks', errors)) {
            const dir = path.join(blocksDir, id);
            const where = `${source.prefix}blocks/${id}`;
            try {
                const template = await readOptional(path.join(dir, 'template.njk'));
                if (template === undefined) {
                    errors.push(`${where}: template.njk is missing`);
                    continue;
                }
                const info = (await readOptional(path.join(dir, 'type.yml'), parseYaml)) ?? {};
                const schema = await readOptional(path.join(dir, 'schema.json'), JSON.parse);
                types.set(id, {
                    id,
                    name: info.name ?? id,
                    description: info.description ?? '',
                    builtIn: source.builtIn,
                    labels: info.labels ?? {},
                    skeleton: info.skeleton ?? { fields: {}, content: [] },
                    roles: parseRoles(info.roles),
                    schema: schema ?? null,
                    validate: schema ? ajv.compile(schema) : null,
                    fields: describeFields(schema, ajv),
                    template: compile(template, env, path.join(dir, 'template.njk')),
                });
            } catch (e) {
                errors.push(`${where}: ${e.message}`);
            }
        }
    }
    return types;
}

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** type.yml's or theme.yml's default `options`, checked: a mapping, whose `icv` is one too. Throws with a message. */
function parseDefaultOptions(options) {
    if (options === undefined) {
        return {};
    }
    if (!isMapping(options) || (options[APP_KEY] !== undefined && !isMapping(options[APP_KEY]))) {
        throw new Error(`"options" must be a mapping, as a page's are, with "${APP_KEY}" a mapping too`);
    }
    return options;
}

/** `localOptions`, checked: a list of option keys. Throws with a message. */
function parseLocalOptions(keys) {
    if (keys === undefined) {
        return [];
    }
    if (!Array.isArray(keys) || !keys.every(key => typeof key === 'string' && key)) {
        throw new Error('"localOptions" must be a list of option keys');
    }
    return keys;
}

/** A contract version, checked: 0 (none) when left out. Throws with a message. */
function parseContract(contract = 0) {
    if (!Number.isInteger(contract) || contract < 0) {
        throw new Error('"contract" must be a version number, e.g. 1');
    }
    return contract;
}

async function loadPageTypes(sources, ajv, errors) {
    const pageTypes = new Map();
    for (const source of sources) {
        const pagesDir = path.join(source.dir, 'pages');
        for (const id of await ownNames(source, subdirs(pagesDir), 'pages', errors)) {
            const dir = path.join(pagesDir, id);
            const where = `${source.prefix}pages/${id}`;
            try {
                const info = await readOptional(path.join(dir, 'type.yml'), parseYaml);
                if (info === undefined) {
                    errors.push(`${where}: type.yml is missing`);
                    continue;
                }
                const schema = await readOptional(path.join(dir, 'schema.json'), JSON.parse);
                const options = parseDefaultOptions(info.options);
                if (options[APP_KEY] && Object.hasOwn(options[APP_KEY], 'adjust')) {
                    throw new Error(`"options.${APP_KEY}.adjust": a page type cannot set the sizes of its pages; a page sets its own`);
                }
                const contract = parseContract(info.contract);
                if (contract > THEME_CONTRACT) {
                    errors.push(`${where}: "contract" ${contract} is newer than this app knows (${THEME_CONTRACT})`);
                }
                pageTypes.set(id, {
                    id,
                    name: info.name ?? id,
                    description: info.description ?? '',
                    builtIn: source.builtIn,
                    skeleton: info.skeleton ?? {},
                    options,
                    localOptions: parseLocalOptions(info.localOptions),
                    contract,
                    schema: schema ?? null,
                    check: pageCheck(ajv, id, schema ?? null),
                });
            } catch (e) {
                errors.push(`${where}: ${e.message}`);
            }
        }
    }
    return pageTypes;
}

/** Every theme.yml, read but not built yet, so a theme can extend one that comes later. */
async function readThemes(sources, errors) {
    const infos = new Map();
    for (const source of sources) {
        const themesDir = path.join(source.dir, 'themes');
        for (const id of await ownNames(source, subdirs(themesDir), 'themes', errors)) {
            const dir = path.join(themesDir, id);
            const where = `${source.prefix}themes/${id}`;
            try {
                const info = await readOptional(path.join(dir, 'theme.yml'), parseYaml);
                if (info === undefined) {
                    errors.push(`${where}: theme.yml is missing`);
                    continue;
                }
                infos.set(id, { info, dir, where, source });
            } catch (e) {
                errors.push(`${where}: ${e.message}`);
            }
        }
    }
    return infos;
}

async function buildThemes(infos, types, pageTypes, env, errors) {
    const themes = new Map();
    const build = async (id, chain = []) => {
        if (themes.has(id)) {
            return themes.get(id);
        }
        const { info, dir, where, source } = infos.get(id);
        const read = async (key, file) => {
            if (typeof file !== 'string' || !file) {
                throw new Error(`"${key}" must name a file`);
            }
            const full = path.resolve(dir, file);
            if (!full.startsWith(source.limit + path.sep)) {
                throw new Error(`"${key}": ${file} is outside ${source.builtIn ? 'the app\'s definitions' : 'the database'}`);
            }
            const text = await readOptional(full);
            if (text === undefined) {
                throw new Error(`"${key}": ${file} not found`);
            }
            return { text, full };
        };
        let parent = null;
        if (info.extends !== undefined) {
            if (chain.includes(info.extends) || info.extends === id) {
                throw Object.assign(new Error(`"extends" goes in a circle: ${[...chain, id, info.extends].join(' -> ')}`), { circle: true });
            }
            if (!infos.has(info.extends)) {
                throw new Error(`"extends" names unknown theme "${info.extends}"`);
            }
            try {
                parent = await build(info.extends, [...chain, id]);
            } catch (e) {
                // Reported once, by the theme that has the problem; one that only extends it says so.
                throw e.circle || chain.length ? e : new Error(`"extends": theme "${info.extends}" has a problem (${e.message})`);
            }
        }
        const pageType = info.pageType ?? parent?.pageType ?? DEFAULT_PAGE_TYPE;
        if (typeof pageType !== 'string' || !pageType) {
            throw new Error(`"pageType" must name a page type, e.g. ${DEFAULT_PAGE_TYPE}`);
        }
        if (!pageTypes.has(pageType)) {
            throw new Error(`"pageType" names unknown page type "${pageType}"`);
        }
        if (parent && parent.pageType !== pageType) {
            throw new Error(`it lays out "${pageType}" pages, but "${info.extends}" lays out "${parent.pageType}" pages`);
        }
        const contract = info.contract !== undefined ? parseContract(info.contract) : parent?.contract ?? 0;
        const offered = pageTypes.get(pageType).contract;
        if (contract > offered) {
            errors.push(`${where}: "contract" ${contract} is newer than page type "${pageType}" defines (${offered}); its sizes may not adjust as the theme expects`);
        }
        const options = parseDefaultOptions(info.options);
        if (options[APP_KEY] && Object.hasOwn(options[APP_KEY], 'theme')) {
            throw new Error(`"options.${APP_KEY}.theme": a theme cannot choose the theme`);
        }
        if (options[APP_KEY] && Object.hasOwn(options[APP_KEY], 'adjust')) {
            throw new Error(`"options.${APP_KEY}.adjust": a theme sets its sizes in its style`);
        }
        const layout = info.layout !== undefined || !parent ? await read('layout', info.layout) : null;
        const style = info.style !== undefined || !parent ? await read('style', info.style) : null;
        const templates = new Map(parent?.templates ?? []);
        for (const [type, file] of Object.entries(info.templates ?? {})) {
            const t = await read(`templates.${type}`, file);
            templates.set(type, compile(t.text, env, t.full));
            if (!types.has(type)) {
                errors.push(`${where}: "templates" names unknown type "${type}"`);
            }
        }
        const theme = {
            id,
            name: info.name ?? id,
            description: info.description ?? '',
            builtIn: source.builtIn,
            extends: parent?.id ?? null,
            pageType,
            contract,
            options: layered(parent?.options, options),
            localOptions: [...new Set([...(parent?.localOptions ?? []), ...parseLocalOptions(info.localOptions)])],
            layout: layout ? compile(layout.text, env, layout.full) : parent.layout,
            css: [parent?.css, style?.text].filter(css => css !== undefined).join('\n'),
            templates,
        };
        themes.set(id, theme);
        return theme;
    };
    for (const [id, { where }] of infos) {
        try {
            await build(id);
        } catch (e) {
            errors.push(`${where}: ${e.message}`);
        }
    }
    return themes;
}

/** The block types, themes and labels of the database at `root`, with the app's own. */
export async function loadRegistry(root, { builtIn = BUILT_IN_DIR } = {}) {
    const sources = sourcesOf(root, builtIn);
    const errors = [];
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(sources.map(s => s.dir), { noCache: true }), {
        autoescape: true,
        throwOnUndefined: false,
    });
    installFilters(env);

    // Shared template files: the app's come first in the loader, so one not named "_…" would hide the database's.
    for (const source of sources) {
        await ownNames(source, entries(source.dir, e => e.isFile() && e.name !== 'locale.yml'), 'definitions', errors);
    }

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    ajv.addFormat(PARTIAL_DATE_FORMAT, PARTIAL_DATE);
    await loadSchemas(sources, ajv, errors);
    const sharedLabels = await loadLabels(sources, errors);
    const types = await loadTypes(sources, env, ajv, errors);
    const pageTypes = await loadPageTypes(sources, ajv, errors);
    const themes = await buildThemes(await readThemes(sources, errors), types, pageTypes, env, errors);
    const fallbackLayout = compile(FALLBACK_LAYOUT, env, 'fallback-layout.njk');

    return {
        env,
        types,
        pageTypes,
        themes,
        fallbackLayout,
        errors,
        /** The page type a page's `type` names (none names the default), or undefined. */
        pageTypeOf(type) {
            return pageTypes.get(type ?? DEFAULT_PAGE_TYPE);
        },
        /** A type's field roles; see ./roles.js. */
        rolesOf: rolesLookup(types),
        /**
         * Labels for a type in a language: locale.yml's, then the type's own.
         * A label missing in `lang` comes from `fallbackLang` (the app's default), then from English.
         */
        labels(typeId, lang = 'en', fallbackLang = 'en') {
            const type = types.get(typeId);
            const pick = all => ({ ...(all?.en ?? {}), ...(all?.[fallbackLang] ?? {}), ...(all?.[lang] ?? {}) });
            return { ...pick(sharedLabels), ...pick(type?.labels) };
        },
        /**
         * A resolved block with its values read as its type's schema types
         * them: text where a field takes text (`2020` as "2020"), a plain
         * number where it takes numbers, and content items as text. The file
         * is not changed; checks and templates see this.
         */
        typed(block) {
            const fields = typedFields(block.fields, types.get(block.type)?.fields);
            const content = typedContent(block.content);
            return fields === block.fields && content === block.content ? block : { ...block, fields, content };
        },
        /** Schema errors for a resolved block, read as typed, as readable strings; empty when it is valid or has no schema. */
        validate(block) {
            const type = types.get(block.type);
            if (!type?.validate) {
                return [];
            }
            const { id, chain, ...data } = this.typed(block);
            return type.validate(data) ? [] : formatAjvErrors(type.validate.errors);
        },
    };
}
