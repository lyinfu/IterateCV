import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULTS, loadConfig } from '../src/app/lib/config.js';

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
        general: { dataDir: path.join(dir, 'mydb'), port: 5000, defaultTheme: '_default', defaultLang: 'zh', trash: true },
        preview: { otherVariantsOpacity: 0.65 },
        ui: { theme: 'auto' },
        writer: DEFAULTS.writer,
    });
});

test('config: ui.theme and the writer settings are read, colours per scheme', async t => {
    const { load } = await configFrom(t, [
        'ui:\n  theme: dark',
        'writer:\n  fontFamily: \'"Iowan Old Style", Georgia, serif\'\n  fontSize: "17"\n  indentSize: 6',
        '  dark:\n    color: "#ddd"\n    background: rgb(20 20 20)',
    ].join('\n'));
    const config = await load();
    assert.equal(config.ui.theme, 'dark');
    assert.deepEqual(config.writer, {
        fontFamily: '"Iowan Old Style", Georgia, serif', fontSize: 17, indentSize: 6,
        light: { color: null, background: null },
        dark: { color: '#ddd', background: 'rgb(20 20 20)' },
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
        assert.deepEqual(config.general, { dataDir: path.join(dir, 'db'), port: 4828, defaultTheme: '_default', defaultLang: 'en', trash: true });
    }
});

test('config: settings outside a group, unknown groups and malformed groups are errors', async t => {
    const cases = [
        ['port: 4828\n', /`port` belongs under `general:`/],
        ['editor:\n  x: 1\n', /unknown settings group `editor`/],
        ['general: [1]\n', /`general` must be a mapping/],
        ['- a\n', /must be a mapping/],
        ['general:\n  trash: yes\n', /`general.trash` must be true or false, not "yes"/],
        ['preview:\n  otherVariantsOpacity: 1.5\n', /`preview.otherVariantsOpacity` must be a number from 0 to 1, not 1.5/],
        ['preview:\n  otherVariantsOpacity: dim\n', /must be a number from 0 to 1, not "dim"/],
        ['preview:\n  otherVariantsOpacity:\n', /must be a number from 0 to 1, not null/],
        ['ui:\n  theme: sepia\n', /`ui.theme` must be one of auto, light, dark, not "sepia"/],
        ['writer:\n  fontSize: 0\n', /`writer.fontSize` must be a number from 6 to 72, not 0/],
        ['writer:\n  indentSize: wide\n', /`writer.indentSize` must be a number from 1 to 16/],
        ['writer:\n  fontFamily: "x; color: red"\n', /`writer.fontFamily` must be a CSS value without/],
        ['writer:\n  light:\n    color: "red</style>"\n', /`writer.light.color` must be a CSS value without/],
        ['writer:\n  dark: black\n', /`writer.dark` must be a mapping/],
    ];
    for (const [text, message] of cases) {
        const { load } = await configFrom(t, text);
        await assert.rejects(load, message);
    }
});
