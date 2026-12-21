// Block types, themes and templates, read from `<root>/meta`:
//
//   meta/types/<type>/template.njk   required: renders one block to HTML
//   meta/types/<type>/schema.json    optional: JSON Schema for a resolved block
//   meta/types/<type>/type.yml       optional: name, description, labels, skeleton
//   meta/themes/<theme>/theme.yml    required: name, description, and the files below
//     layout: layout.njk             the page's HTML (Nunjucks)
//     style: style.css               the page's CSS
//     templates: {<type>: file.njk}  optional: this theme's own template for a block type
//   meta/schemas/*.json              shared schemas, referenced by their $id
//   meta/locale.yml                  labels shared by all types, per language
//   meta/*.njk                       anything templates import or include
// Theme paths are relative to the theme's directory and must stay inside the database.
import fsp from 'node:fs/promises';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import nunjucks from 'nunjucks';
import { parseYaml } from './record.js';
import { isSafeName } from './ids.js';
import { installFilters } from './filters.js';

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

async function subdirs(dir) {
    try {
        return (await fsp.readdir(dir, { withFileTypes: true }))
            .filter(e => e.isDirectory() && isSafeName(e.name))
            .map(e => e.name)
            .sort();
    } catch (e) {
        if (e.code === 'ENOENT') {
            return [];
        }
        throw e;
    }
}

/** Compiles now, so syntax errors show when meta loads rather than at the first render. */
function compile(source, env, file) {
    return new nunjucks.Template(source, env, file, true);
}

export function formatAjvErrors(errors) {
    return (errors ?? []).map(e => `${e.instancePath || '/'} ${e.message}`);
}

export async function loadRegistry(root) {
    const metaDir = path.join(path.resolve(root), 'meta');
    const errors = [];
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(metaDir, { noCache: true }), {
        autoescape: true,
        throwOnUndefined: false,
    });
    installFilters(env);

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const schemaDir = path.join(metaDir, 'schemas');
    let schemaFiles = [];
    try {
        schemaFiles = (await fsp.readdir(schemaDir)).filter(f => f.endsWith('.json')).sort();
    } catch (e) {
        if (e.code !== 'ENOENT') {
            throw e;
        }
    }
    for (const file of schemaFiles) {
        try {
            const schema = JSON.parse(await fsp.readFile(path.join(schemaDir, file), 'utf8'));
            ajv.addSchema(schema, schema.$id ?? file);
        } catch (e) {
            errors.push(`schemas/${file}: ${e.message}`);
        }
    }

    const sharedLabels = (await readOptional(path.join(metaDir, 'locale.yml'), parseYaml).catch(e => {
        errors.push(e.message);
    })) ?? {};

    const types = new Map();
    for (const id of await subdirs(path.join(metaDir, 'types'))) {
        const dir = path.join(metaDir, 'types', id);
        try {
            const source = await readOptional(path.join(dir, 'template.njk'));
            if (source === undefined) {
                errors.push(`types/${id}: template.njk is missing`);
                continue;
            }
            const info = (await readOptional(path.join(dir, 'type.yml'), parseYaml)) ?? {};
            const schema = await readOptional(path.join(dir, 'schema.json'), JSON.parse);
            const type = {
                id,
                name: info.name ?? id,
                description: info.description ?? '',
                labels: info.labels ?? {},
                skeleton: info.skeleton ?? { meta: {}, content: [] },
                schema: schema ?? null,
                validate: schema ? ajv.compile(schema) : null,
                template: compile(source, env, path.join(dir, 'template.njk')),
            };
            types.set(id, type);
        } catch (e) {
            errors.push(`types/${id}: ${e.message}`);
        }
    }

    const themes = new Map();
    const dbRoot = path.resolve(root);
    for (const id of await subdirs(path.join(metaDir, 'themes'))) {
        const dir = path.join(metaDir, 'themes', id);
        const where = `themes/${id}`;
        try {
            const info = await readOptional(path.join(dir, 'theme.yml'), parseYaml);
            if (info === undefined) {
                errors.push(`${where}: theme.yml is missing`);
                continue;
            }
            const read = async (key, file) => {
                if (typeof file !== 'string' || !file) {
                    throw new Error(`"${key}" must name a file`);
                }
                const full = path.resolve(dir, file);
                if (!full.startsWith(dbRoot + path.sep)) {
                    throw new Error(`"${key}": ${file} is outside the database`);
                }
                const text = await readOptional(full);
                if (text === undefined) {
                    throw new Error(`"${key}": ${file} not found`);
                }
                return { text, full };
            };
            const layout = await read('layout', info.layout);
            const style = await read('style', info.style);
            const templates = new Map();
            for (const [type, file] of Object.entries(info.templates ?? {})) {
                const t = await read(`templates.${type}`, file);
                templates.set(type, compile(t.text, env, t.full));
                if (!types.has(type)) {
                    errors.push(`${where}: "templates" names unknown type "${type}"`);
                }
            }
            themes.set(id, {
                id,
                name: info.name ?? id,
                description: info.description ?? '',
                layout: compile(layout.text, env, layout.full),
                css: style.text,
                templates,
            });
        } catch (e) {
            errors.push(`${where}: ${e.message}`);
        }
    }
    const fallbackLayout = compile(FALLBACK_LAYOUT, env, 'fallback-layout.njk');

    return {
        env,
        types,
        themes,
        fallbackLayout,
        errors,
        /**
         * Labels for a type in a language: locale.yml's, then the type's own.
         * A label missing in `lang` comes from `fallbackLang` (the app's default), then from English.
         */
        labels(typeId, lang = 'en', fallbackLang = 'en') {
            const type = types.get(typeId);
            const pick = all => ({ ...(all?.en ?? {}), ...(all?.[fallbackLang] ?? {}), ...(all?.[lang] ?? {}) });
            return { ...pick(sharedLabels), ...pick(type?.labels) };
        },
        /** Schema errors for a resolved block, as readable strings; empty when it is valid or has no schema. */
        validate(block) {
            const type = types.get(block.type);
            if (!type?.validate) {
                return [];
            }
            const { id, chain, ...data } = block;
            return type.validate(data) ? [] : formatAjvErrors(type.validate.errors);
        },
    };
}
