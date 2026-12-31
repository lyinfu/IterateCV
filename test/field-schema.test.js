import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { EXAMPLE_DB } from './helpers.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { describeFields } from '../src/app/lib/field-schema.js';

function ajvWith(...schemas) {
    const ajv = new Ajv2020({ strict: false });
    for (const schema of schemas) {
        ajv.addSchema(schema, schema.$id);
    }
    return ajv;
}

const withFields = (properties, extra = {}) => ({ type: 'object', properties: { fields: { type: 'object', properties, ...extra } } });

test('field schema: the example types describe their fields in schema order, refs followed', async () => {
    const registry = await loadRegistry(EXAMPLE_DB);
    const employment = registry.types.get('employment').fields;
    assert.deepEqual(employment.fields.map(d => [d.name, d.kind, d.required, d.nullable]), [
        ['FormalName', 'text', true, false],
        ['Position', 'text', false, true],
        ['StartDate', 'date', true, false],
        ['EndDate', 'date', false, true],
        ['Location', 'text', false, true],
    ]);
    assert.equal(employment.open, true);
    assert.deepEqual(registry.types.get('skill').fields, { fields: [], open: true });
    assert.match(registry.types.get('profile').fields.fields.find(d => d.name === 'Avatar').description, /image URL/);
});

test('field schema: partial dates are checked as a format', async () => {
    const registry = await loadRegistry(EXAMPLE_DB);
    const block = { type: 'employment', fields: { FormalName: 'X', StartDate: '1938-13-01x' }, content: [] };
    assert.ok(registry.validate(block).some(problem => /StartDate/.test(problem)));
    assert.deepEqual(registry.validate({ ...block, fields: { FormalName: 'X', StartDate: '1938-03' } }), []);
});

test('field schema: kinds come from the shape of each field', () => {
    const common = { $id: 'c', $defs: { when: { type: 'string', format: 'partial-date' } } };
    const schema = withFields({
        Name: { type: 'string', title: 'Full name' },
        Year: { type: 'integer' },
        Level: { enum: ['junior', 'senior', null] },
        Remote: { type: 'boolean' },
        Since: { anyOf: [{ $ref: 'c#/$defs/when' }, { type: 'null' }], description: 'beside the ref' },
        Tags: { type: 'array', items: { type: 'string' } },
        Scores: { type: 'array', items: { type: 'integer' } },
        Rows: { type: 'array', items: { type: 'object' } },
        Bare: { type: 'array' },
        Tuple: { type: 'array', prefixItems: [{ type: 'string' }] },
        Either: { anyOf: [{ type: 'string' }, { type: 'number' }] },
        Mixed: { anyOf: [{ type: 'string' }, { type: 'object' }] },
        Missing: { $ref: 'nowhere#/x' },
        Anything: {},
    }, { additionalProperties: false });
    const described = describeFields(schema, ajvWith(common));
    const by = Object.fromEntries(described.fields.map(d => [d.name, d]));
    assert.equal(described.open, false);
    assert.equal(by.Name.title, 'Full name');
    assert.deepEqual([by.Year.kind, by.Year.numeric], ['text', true]);
    assert.deepEqual([by.Level.kind, by.Level.options, by.Level.nullable], ['choice', ['junior', 'senior'], true]);
    assert.equal(by.Remote.kind, 'toggle');
    assert.deepEqual([by.Since.kind, by.Since.nullable, by.Since.description], ['date', true, 'beside the ref']);
    assert.deepEqual([by.Tags.kind, by.Tags.numeric], ['list', undefined]);
    assert.deepEqual([by.Scores.kind, by.Scores.numeric], ['list', true]);
    assert.deepEqual([by.Rows.kind, by.Bare.kind, by.Tuple.kind], ['raw', 'raw', 'raw']);
    assert.deepEqual([by.Either.kind, by.Either.numeric], ['text', undefined]);
    assert.equal(by.Mixed.kind, 'raw');
    assert.equal(by.Missing.kind, 'raw');
    assert.equal(by.Anything.kind, 'text');
    assert.equal(describeFields(null, ajvWith()), null);
});
