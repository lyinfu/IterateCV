import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseYaml } from './record.js';

/** The settings groups of config.yaml, each with its defaults. A new group is a new key here. */
export const DEFAULTS = {
    general: { dataDir: './db', port: 4828, defaultTheme: 'default', defaultLang: 'en' },
    preview: { otherVariantsOpacity: 0.65 },
};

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
    const config = {};
    for (const [group, defaults] of Object.entries(DEFAULTS)) {
        const values = raw[group] ?? {};
        if (!isMapping(values)) {
            throw new Error(`${configPath}: \`${group}\` must be a mapping`);
        }
        config[group] = { ...defaults, ...values };
    }
    config.general.dataDir = path.resolve(path.dirname(configPath), String(config.general.dataDir));
    config.general.port = Number(config.general.port);
    config.preview.otherVariantsOpacity = opacityFrom(config.preview.otherVariantsOpacity, `${configPath}: \`preview.otherVariantsOpacity\``);
    return config;
}

function opacityFrom(value, name) {
    const opacity = Number(value);
    if (value === null || value === '' || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
        throw new Error(`${name} must be a number from 0 to 1, not ${JSON.stringify(value)}`);
    }
    return opacity;
}

function isMapping(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
