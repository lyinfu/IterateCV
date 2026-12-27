import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dumpYaml, parseRecordText, parseYaml } from '../src/app/lib/record.js';
import { parseLink as serverParseLink } from '../src/app/lib/links.js';
import { EXAMPLE_DB, loadAppModules } from './helpers.js';

const { builder } = await loadAppModules();
const pageText = parseRecordText(await fsp.readFile(path.join(EXAMPLE_DB, 'data/pages/default-en-3fr8ws.icv.md'), 'utf8')).yaml;

test('builder: writes YAML exactly as the server does', () => {
    const data = builder.parseYaml(pageText);
    assert.deepEqual(data, parseYaml(pageText));
    assert.equal(builder.dumpYaml(data), dumpYaml(parseYaml(pageText)));
    assert.equal(builder.parseYaml(pageText).sections[3].blocks[0].use, '[[hamon-academy-modules-1cx9ga.icv]]');
    assert.equal(data.sections[2].blocks[2].fields.StartDate, '2026-01-01', 'dates stay strings');
    assert.throws(() => builder.parseYaml('- a'), /mapping/);
});

test('builder: links follow the server rules', () => {
    for (const l of ['[[a-1.icv]]', '[[a-1]]', '[[a-1.md]]', '[[x/a-1.icv.md|A]]', 'a-1', null, '[[ ]]', '[[.icv]]']) {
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
    assert.equal(dumped.split('\n')[builder.locate(dumped, 2, 1)], '      - use: "[[stardust-leadership-3nv6ty.icv]]"');
    const flat = 'title: x\nsections:\n- title: A\n  blocks:\n  - use: "[[a]]"\n  # a comment\n  - use: "[[b]]"\n- title: B\n  blocks: []\nreferences: {}\n';
    assert.equal(flat.split('\n')[builder.locate(flat, 0, 1)], '  - use: "[[b]]"');
    assert.equal(flat.split('\n')[builder.locate(flat, 1)], '- title: B');
    assert.equal(builder.locate(flat, 1, 0), -1, 'a flow-style list cannot be located');
    assert.equal(builder.locate('sections: []\n', 0), -1);
});
