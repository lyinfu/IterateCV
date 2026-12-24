import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/app/lib/config.js';

async function configFrom(t, text) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-config-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'config.yaml');
    if (text !== null) {
        await fsp.writeFile(file, text);
    }
    return { dir, load: () => loadConfig(file) };
}

test('config: config.example.yaml is a valid config for the demo database', async () => {
    const config = await loadConfig(path.join(import.meta.dirname, '..', 'config.example.yaml'));
    assert.equal(config.general.dataDir, path.join(import.meta.dirname, '..', 'example', 'db'));
});

test('config: settings are read and kept in their groups', async t => {
    const { dir, load } = await configFrom(t, 'general:\n  dataDir: ./mydb\n  port: "5000"\n  defaultLang: zh\n');
    const config = await load();
    assert.deepEqual(config, {
        general: { dataDir: path.join(dir, 'mydb'), port: 5000, defaultTheme: 'default', defaultLang: 'zh' },
        preview: { otherVariantsOpacity: 0.65 },
    });
});

test('config: preview.otherVariantsOpacity is read as a number', async t => {
    const { load } = await configFrom(t, 'preview:\n  otherVariantsOpacity: "0.4"\n');
    assert.equal((await load()).preview.otherVariantsOpacity, 0.4);
});

test('config: a missing file is an error', async t => {
    const { load } = await configFrom(t, null);
    await assert.rejects(load, e => e.code === 'ENOENT' && /no such file/.test(e.message));
});

test('config: an empty file or group gives the defaults', async t => {
    for (const text of ['', 'general:\n']) {
        const { dir, load } = await configFrom(t, text);
        const config = await load();
        assert.deepEqual(config.general, { dataDir: path.join(dir, 'db'), port: 4828, defaultTheme: 'default', defaultLang: 'en' });
    }
});

test('config: settings outside a group, unknown groups and malformed groups are errors', async t => {
    const cases = [
        ['port: 4828\n', /`port` belongs under `general:`/],
        ['editor:\n  x: 1\n', /unknown settings group `editor`/],
        ['general: [1]\n', /`general` must be a mapping/],
        ['- a\n', /must be a mapping/],
        ['preview:\n  otherVariantsOpacity: 1.5\n', /`preview.otherVariantsOpacity` must be a number from 0 to 1, not 1.5/],
        ['preview:\n  otherVariantsOpacity: dim\n', /must be a number from 0 to 1, not "dim"/],
        ['preview:\n  otherVariantsOpacity:\n', /must be a number from 0 to 1, not null/],
    ];
    for (const [text, message] of cases) {
        const { load } = await configFrom(t, text);
        await assert.rejects(load, message);
    }
});
