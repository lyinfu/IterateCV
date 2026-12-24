import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseYaml } from './record.js';

/** The settings groups of config.yaml, each with its defaults. A new group is a new key here. */
export const DEFAULTS = {
    general: { dataDir: './db', port: 4828, defaultTheme: 'default', defaultLang: 'en' },
};

/**
 * Reads config.yaml. Settings are grouped by top-level key (`general`, …), and the result has
 * the same shape: `config.general.port`. `general.dataDir` is relative to the config file.
 */
export async function loadConfig(file) {
    const configPath = path.resolve(file);
    let raw = {};
    try {
        raw = parseYaml(await fsp.readFile(configPath, 'utf8')) ?? {};
    } catch (e) {
        if (e.code !== 'ENOENT') {
            throw new Error(`${configPath}: ${e.message}`);
        }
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
    return config;
}

function isMapping(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
