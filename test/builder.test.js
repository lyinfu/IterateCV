import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dumpYaml, parseRecordText, parseYaml } from '../src/app/lib/record.js';
import { parseLink as serverParseLink } from '../src/app/lib/links.js';
import { EXAMPLE_DB } from './helpers.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** builder.js imports js-yaml by its browser URL; load a copy that imports the local package. */
async function loadBuilder() {
    const source = await fsp.readFile(path.join(HERE, '..', 'src', 'app', 'builder.js'), 'utf8');
    const jsYaml = import.meta.resolve('js-yaml');
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-builder-'));
    const file = path.join(dir, 'builder.mjs');
    await fsp.writeFile(file, source.replace("'/vendor/js-yaml.mjs'", JSON.stringify(jsYaml)));
    return import(pathToFileURL(file).href);
}

const builder = await loadBuilder();
const pageText = parseRecordText(await fsp.readFile(path.join(EXAMPLE_DB, 'data/pages/default-en-3fr8ws.yml.md'), 'utf8')).yaml;

test('builder: writes YAML exactly as the server does', () => {
    const data = builder.parseYaml(pageText);
    assert.deepEqual(data, parseYaml(pageText));
    assert.equal(builder.dumpYaml(data), dumpYaml(parseYaml(pageText)));
    assert.equal(builder.parseYaml(pageText).sections[3].blocks[0].use, '[[hamon-academy-modules-1cx9ga.yml]]');
    assert.equal(data.sections[2].blocks[2].meta.StartDate, '2026-01-01', 'dates stay strings');
    assert.throws(() => builder.parseYaml('- a'), /mapping/);
});

test('builder: links follow the server rules', () => {
    for (const l of ['[[a-1.yml]]', '[[a-1]]', '[[x/a-1.yml.md|A]]', 'a-1', null, '[[ ]]']) {
        assert.equal(builder.parseLink(l), serverParseLink(l), String(l));
    }
});

test('builder: finds sections and blocks in the text', () => {
    const lines = pageText.split('\n');
    const at = (si, bi) => lines[builder.locate(pageText, si, bi)];
    assert.equal(at(0), '  - remarks: Contact details; the phone number is left out on purpose.');
    assert.equal(at(2), '  - title: EXPERIENCE');
    assert.equal(at(2, 2), '      - type: employment');
    assert.equal(at(5, 3), '      - raw: "*Fluent in Hamon breathing and dramatic poses.*"');
    assert.equal(builder.locate(pageText, 9), -1);
    assert.equal(builder.locate(pageText, 0, 5), -1);

    // The same after the builder rewrites the text, and in unindented and hand-written styles.
    const dumped = builder.dumpYaml(builder.parseYaml(pageText));
    assert.equal(dumped.split('\n')[builder.locate(dumped, 2, 1)], '      - use: "[[stardust-leadership-3nv6ty.yml]]"');
    const flat = 'title: x\nsections:\n- title: A\n  blocks:\n  - use: "[[a]]"\n  # a comment\n  - use: "[[b]]"\n- title: B\n  blocks: []\nreferences: {}\n';
    assert.equal(flat.split('\n')[builder.locate(flat, 0, 1)], '  - use: "[[b]]"');
    assert.equal(flat.split('\n')[builder.locate(flat, 1)], '- title: B');
    assert.equal(builder.locate(flat, 1, 0), -1, 'a flow-style list cannot be located');
    assert.equal(builder.locate('sections: []\n', 0), -1);
});
