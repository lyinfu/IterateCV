import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseYaml } from './record.js';

/** The settings groups of config.yaml, each with its defaults. A new group is a new key here. */
export const DEFAULTS = {
    general: { dataDir: './db', port: 4828, defaultTheme: '_default', defaultLang: 'en', trash: true },
    preview: { otherVariantsOpacity: 0.65 },
    ui: { theme: 'auto' },
    writer: {
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        fontSize: 15,
        indentSize: 2,
        // Null colours are the app's own, which follow the theme.
        light: { color: null, background: null },
        dark: { color: null, background: null },
    },
};

export const UI_THEMES = ['auto', 'light', 'dark'];

/**
 * Reads a config file (config.yaml; config.example.yaml is the template). Settings are grouped by
 * top-level key (`general`, …), and the result has the same shape: `config.general.port`.
 * Settings left out take their defaults. `general.dataDir` is relative to the config file.
 * A missing file is an error with `code: 'ENOENT'`.
 */
export async function loadConfig(file) {
    const configPath = path.resolve(file);
    let text;
    try {
        text = await fsp.readFile(configPath, 'utf8');
    } catch (e) {
        throw Object.assign(new Error(`${configPath}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`), { code: e.code });
    }
    let raw;
    try {
        raw = parseYaml(text) ?? {};
    } catch (e) {
        throw new Error(`${configPath}: ${e.message}`);
    }
    for (const key of Object.keys(raw)) {
        if (!(key in DEFAULTS)) {
            const group = Object.keys(DEFAULTS).find(g => key in DEFAULTS[g]);
            throw new Error(group
                ? `${configPath}: \`${key}\` belongs under \`${group}:\``
                : `${configPath}: unknown settings group \`${key}\``);
        }
    }
    const setting = key => `${configPath}: \`${key}\``;
    const config = {};
    for (const [group, defaults] of Object.entries(DEFAULTS)) {
        const values = raw[group] ?? {};
        if (!isMapping(values)) {
            throw new Error(`${setting(group)} must be a mapping`);
        }
        config[group] = mergedGroup(defaults, values, key => setting(`${group}.${key}`));
    }
    config.general.dataDir = path.resolve(path.dirname(configPath), String(config.general.dataDir));
    config.general.port = Number(config.general.port);
    config.general.trash = booleanFrom(config.general.trash, setting('general.trash'));
    config.preview.otherVariantsOpacity = numberFrom(config.preview.otherVariantsOpacity, setting('preview.otherVariantsOpacity'), { min: 0, max: 1 });
    config.ui.theme = themeFrom(config.ui.theme, setting('ui.theme'));
    config.writer = writerFrom(config.writer, key => setting(`writer.${key}`));
    return config;
}

/** Defaults overridden by values, one level deeper for settings that are themselves mappings (`writer.light`). */
function mergedGroup(defaults, values, name) {
    const merged = { ...defaults, ...values };
    for (const [key, value] of Object.entries(defaults)) {
        if (!isMapping(value)) {
            continue;
        }
        const own = values[key] ?? {};
        if (!isMapping(own)) {
            throw new Error(`${name(key)} must be a mapping`);
        }
        merged[key] = { ...value, ...own };
    }
    return merged;
}

function themeFrom(value, name) {
    if (!UI_THEMES.includes(value)) {
        throw new Error(`${name} must be one of ${UI_THEMES.join(', ')}, not ${JSON.stringify(value)}`);
    }
    return value;
}

function writerFrom(writer, name) {
    const colours = scheme => ({
        color: cssValueFrom(writer[scheme].color, name(`${scheme}.color`), { optional: true }),
        background: cssValueFrom(writer[scheme].background, name(`${scheme}.background`), { optional: true }),
    });
    return {
        fontFamily: cssValueFrom(writer.fontFamily, name('fontFamily')),
        fontSize: numberFrom(writer.fontSize, name('fontSize'), { min: 6, max: 72 }),
        indentSize: numberFrom(writer.indentSize, name('indentSize'), { min: 1, max: 16 }),
        light: colours('light'),
        dark: colours('dark'),
    };
}

// Values go into the app's CSS as written, so they cannot end a declaration or the style element.
function cssValueFrom(value, name, { optional = false } = {}) {
    if (optional && (value === null || value === '')) {
        return null;
    }
    if (typeof value !== 'string' || !value.trim() || /[;{}<>\\]/.test(value)) {
        throw new Error(`${name} must be a CSS value without ; { } < > or \\, not ${JSON.stringify(value)}`);
    }
    return value.trim();
}

function booleanFrom(value, name) {
    if (typeof value !== 'boolean') {
        throw new Error(`${name} must be true or false, not ${JSON.stringify(value)}`);
    }
    return value;
}

function numberFrom(value, name, { min, max }) {
    const number = Number(value);
    if (value === null || value === '' || !Number.isFinite(number) || number < min || number > max) {
        throw new Error(`${name} must be a number from ${min} to ${max}, not ${JSON.stringify(value)}`);
    }
    return number;
}

function isMapping(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
