import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { EXAMPLE_DB } from './helpers.js';
import { loadRegistry } from '../src/app/lib/registry.js';
import { describeFields, isPlainNumber, typedContent, typedFields } from '../src/app/lib/field-schema.js';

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
        Year: { type: 'integer', minimum: 1900, multipleOf: 1 },
        Rate: { type: ['number', 'null'], exclusiveMaximum: 1 },
        Label: { type: 'string', minimum: 3 },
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
        NumberOrAnything: { anyOf: [{ type: 'number' }, {}] },
        NullOrAnything: { oneOf: [{ type: 'null' }, { description: 'any' }] },
    }, { additionalProperties: false });
    const described = describeFields(schema, ajvWith(common));
    const by = Object.fromEntries(described.fields.map(d => [d.name, d]));
    assert.equal(described.open, false);
    assert.equal(by.Name.title, 'Full name');
    assert.deepEqual([by.Year.kind, by.Year.numbers, by.Year.integer, by.Year.minimum, by.Year.multipleOf], ['text', 'only', true, 1900, 1]);
    assert.deepEqual([by.Rate.numbers, by.Rate.integer, by.Rate.exclusiveMaximum, by.Rate.nullable], ['only', undefined, 1, true]);
    assert.deepEqual([by.Label.numbers, by.Label.minimum], [undefined, undefined], 'number limits only for fields that take numbers');
    assert.deepEqual([by.Level.kind, by.Level.options, by.Level.nullable], ['choice', ['junior', 'senior'], true]);
    assert.equal(by.Remote.kind, 'toggle');
    assert.deepEqual([by.Since.kind, by.Since.nullable, by.Since.description], ['date', true, 'beside the ref']);
    assert.deepEqual([by.Tags.kind, by.Tags.numbers], ['list', undefined]);
    assert.deepEqual([by.Scores.kind, by.Scores.numbers, by.Scores.integer], ['list', 'only', true]);
    assert.deepEqual([by.Rows.kind, by.Bare.kind, by.Tuple.kind], ['raw', 'raw', 'raw']);
    assert.deepEqual([by.Either.kind, by.Either.numbers], ['text', 'also']);
    assert.equal(by.Mixed.kind, 'raw');
    assert.equal(by.Missing.kind, 'raw');
    assert.deepEqual([by.Anything.kind, by.Anything.numbers], ['text', 'also']);
    assert.deepEqual([by.NumberOrAnything.kind, by.NumberOrAnything.numbers], ['text', 'also'], 'a branch that takes anything is not narrowed by the others');
    assert.deepEqual([by.NullOrAnything.kind, by.NullOrAnything.numbers, by.NullOrAnything.nullable], ['text', 'also', true]);
    assert.equal(describeFields(null, ajvWith()), null);
});

test('field schema: a plain number is written exactly as the number prints', () => {
    for (const plain of ['56', '-3', '1.5', '0']) {
        assert.equal(isPlainNumber(plain), true, plain);
    }
    for (const kept of ['007', '1.50', '1e3', '0x10', '+44 1234', ' 5', '-0', '12345678901234567890', '.5', '', 56]) {
        assert.equal(isPlainNumber(kept), false, String(kept));
    }
});

test('field schema: values are read as the schema types them, empty ones as written', () => {
    const described = { fields: [
        { name: 'Position', kind: 'text' },
        { name: 'Year', kind: 'text', numbers: 'only' },
        { name: 'Either', kind: 'text', numbers: 'also' },
        { name: 'Start', kind: 'date' },
        { name: 'Level', kind: 'choice', options: ['2020', 3] },
        { name: 'Tags', kind: 'list' },
        { name: 'Remote', kind: 'toggle' },
    ] };
    const fields = { Position: 2020, Year: '1999', Either: 5, Start: 1938, Level: 2020, Tags: [1, 'a'], Remote: true, Other: 7, Empty: '' };
    assert.deepEqual(typedFields(fields, described),
        { Position: '2020', Year: 1999, Either: 5, Start: '1938', Level: '2020', Tags: ['1', 'a'], Remote: true, Other: 7, Empty: '' });
    assert.deepEqual(typedFields({ Year: '007', Position: true, Start: null, Level: '3' }, described),
        { Year: '007', Position: 'true', Start: null, Level: 3 }, 'text that is not a plain number stays text, to be flagged');
    assert.deepEqual(typedFields({ Position: '' }, described), { Position: '' }, '"" stays "", null stays null');
    assert.deepEqual(typedFields({ Level: ['2020'] }, described), { Level: ['2020'] }, 'a list is not read as the option it prints as');
    assert.deepEqual(typedFields({ Level: { a: 1 } }, { fields: [{ name: 'Level', kind: 'choice', options: [{ b: 2 }] }] }),
        { Level: { a: 1 } }, 'nor a mapping as another mapping');
    const same = { A: 1 };
    assert.equal(typedFields(same, { fields: [] }), same);
    assert.deepEqual(typedContent([2020, 'x', { Modules: [1, 'y'] }, true]), ['2020', 'x', { Modules: ['1', 'y'] }, 'true']);
});

test('field schema: unquoted YAML values a schema types as text are valid, and templates get text', async () => {
    const registry = await loadRegistry(EXAMPLE_DB);
    const block = { type: 'employment', fields: { FormalName: 'X', Position: 2020, StartDate: 1938 }, content: [2020] };
    assert.deepEqual(registry.validate(block), []);
    const typed = registry.typed(block);
    assert.deepEqual([typed.fields.Position, typed.fields.StartDate, typed.content[0]], ['2020', '1938', '2020']);
    assert.equal(block.fields.Position, 2020, 'the block itself is not changed');
});
