import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseYaml } from './record.js';

export const DEFAULTS = { dataDir: './db', host: '127.0.0.1', port: 4317, defaultTheme: 'default', defaultLang: 'en' };

/** Reads config.yaml. `dataDir` is relative to the config file. */
export async function loadConfig(file) {
    const configPath = path.resolve(file);
    let raw = {};
    try {
        raw = parseYaml(await fsp.readFile(configPath, 'utf8'));
    } catch (e) {
        if (e.code !== 'ENOENT') {
            throw new Error(`${configPath}: ${e.message}`);
        }
    }
    const config = { ...DEFAULTS, ...raw };
    config.dataDir = path.resolve(path.dirname(configPath), String(config.dataDir));
    config.port = Number(config.port);
    return config;
}
