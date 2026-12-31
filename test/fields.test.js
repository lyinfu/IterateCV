import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { fields } = await loadAppModules();

test('fields: written as YAML lines, empty values as "Name:"', () => {
    assert.deepEqual(fields.fieldsLines({ FormalName: 'Speedwagon', EndDate: null, Year: 5 }), [
        'fields:', '  FormalName: Speedwagon', '  EndDate:', '  Year: 5',
    ]);
    assert.deepEqual(fields.fieldsLines({}), ['fields: {}']);
    assert.deepEqual(fields.fieldsLines(undefined), []);
});

test('fields: a field keeps its place, and a new one goes where the schema puts it', () => {
    const order = ['FormalName', 'Position', 'StartDate', 'EndDate'];
    assert.deepEqual(Object.keys(fields.withField({ StartDate: 'a', FormalName: 'b' }, 'FormalName', 'c', order)), ['StartDate', 'FormalName']);
    assert.deepEqual(Object.keys(fields.withField({ FormalName: 'a', StartDate: 'b', Other: 1 }, 'Position', 'p', order)), ['FormalName', 'Position', 'StartDate', 'Other']);
    assert.deepEqual(Object.keys(fields.withField({ FormalName: 'a', Other: 1 }, 'EndDate', null, order)), ['FormalName', 'EndDate', 'Other']);
    assert.deepEqual(Object.keys(fields.withField({ Other: 1 }, 'New', 2, order)), ['Other', 'New']);
    assert.deepEqual(fields.withField({ A: 1, B: 2 }, 'A', undefined), { B: 2 });
});

test('fields: what is typed keeps the value as written while it shows it, and empty is null whatever the schema', () => {
    const text = { kind: 'text', nullable: true };
    assert.equal(fields.valueFromInput('5', text, 5), 5);
    assert.equal(fields.valueFromInput('', text, ''), null, '"" typed in, then emptied again, is null');
    assert.equal(fields.valueFromInput('', text, 'was'), null);
    assert.equal(fields.valueFromInput('', { kind: 'text', nullable: false }, 'was'), null, 'the schema does not decide');
    assert.equal(fields.valueFromInput('', text, undefined), undefined, 'a field that was not written is not written again');
    assert.equal(fields.valueFromInput('2020', text, undefined), '2020');
});

test('fields: a plain number is a number where the schema takes numbers, and anything else is kept as typed', () => {
    for (const plain of ['56', '-3', '1.5', '0']) {
        assert.equal(fields.isPlainNumber(plain), true, plain);
    }
    for (const kept of ['007', '1.50', '1e3', '0x10', '+44 1234', ' 5', '-0', '12345678901234567890', '.5', '']) {
        assert.equal(fields.isPlainNumber(kept), false, kept);
    }
    const textOnly = { kind: 'text', nullable: true };
    const also = { ...textOnly, numbers: 'also' };
    const only = { ...textOnly, numbers: 'only' };
    assert.equal(fields.valueFromInput('2020', textOnly, undefined), '2020', 'a field that takes only text');
    assert.equal(fields.valueFromInput('2020', also, undefined), 2020, 'as the Raw view reads it');
    assert.equal(fields.valueFromInput('007', also, undefined), '007', 'which the Raw view would read as 7');
    assert.equal(fields.valueFromInput('1.5', only, undefined), 1.5);
    assert.equal(fields.valueFromInput('0x10', only, undefined), '0x10', 'kept, to be flagged, not read as 16');
    assert.equal(fields.valueFromInput('5', also, '5'), '5', 'text left alone stays text');
});

test('fields: numbers are checked as the schema asks', () => {
    const row = (descriptor, value) => ({ descriptor: { name: 'N', kind: 'text', required: false, nullable: true, ...descriptor }, kind: 'text', own: true, value });
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only' }, '0x10')), ['Write a number, such as 12 or 1.5']);
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only', integer: true }, 1.5)), ['Write a whole number']);
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only', minimum: 1900 }, 1850)), ['At least 1900']);
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only', exclusiveMaximum: 1 }, 1)), ['Less than 1']);
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only', multipleOf: 0.1 }, 0.3)), [], 'decimal steps, near enough');
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'only', multipleOf: 5 }, 12)), ['A multiple of 5']);
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'also', minimum: 3, minLength: 5 }, 'abc')), ['At least 5 characters'], 'text gets the text checks');
    assert.deepEqual(fields.fieldProblems(row({ numbers: 'also', minimum: 3, minLength: 5 }, 2)), ['At least 3'], 'a number the number checks');
});

test('fields: only an input holding empty text is marked, as "empty"', () => {
    assert.equal(fields.placeholderOf('', 'text'), 'empty');
    assert.equal(fields.placeholderOf('', 'date'), 'empty');
    assert.equal(fields.placeholderOf(null, 'text'), '');
    assert.equal(fields.placeholderOf(undefined, 'text'), '');
    assert.equal(fields.placeholderOf(null, 'date'), 'yyyy-mm-dd');
});

test('fields: rows list the schema fields, then the others, with what each inherits', () => {
    const described = { fields: [{ name: 'FormalName', kind: 'text', required: true, nullable: false }, { name: 'Remote', kind: 'toggle', required: false, nullable: false }], open: true };
    const rows = fields.fieldRows(described, { Remote: 'yes', Extra: { a: 1 } }, { FormalName: 'Base', Note: 'n' });
    assert.deepEqual(rows.map(row => [row.name, row.listed, row.own, row.inherited, row.kind]), [
        ['FormalName', true, false, 'Base', 'text'],
        ['Remote', true, true, undefined, 'raw'],
        ['Extra', false, true, undefined, 'raw'],
        ['Note', false, false, 'n', 'text'],
    ]);
});

test('fields: a list field takes an array of text, and anything else is left to the Raw view', () => {
    const described = { fields: [{ name: 'Tags', kind: 'list', required: false, nullable: false }], open: true };
    const kindOf = value => fields.fieldRows(described, { Tags: value }, undefined)[0].kind;
    assert.equal(kindOf(['a', 2]), 'list');
    assert.equal(kindOf([]), 'list');
    assert.equal(kindOf([{ a: 1 }]), 'raw');
    assert.equal(kindOf('a'), 'raw');
    assert.equal(fields.fieldRows(described, {}, undefined)[0].kind, 'list');
});

test('fields: problems a field shows from its own schema', () => {
    const date = { name: 'StartDate', kind: 'date', required: true, nullable: false, pattern: '^\\d{4}(-\\d{1,2}(-\\d{1,2})?)?$' };
    const row = (descriptor, value, extra = {}) => ({ descriptor, own: true, value, kind: descriptor.kind, ...extra });
    assert.deepEqual(fields.fieldProblems(row(date, '')), ['Required']);
    assert.deepEqual(fields.fieldProblems(row(date, null)), ['Required']);
    assert.deepEqual(fields.fieldProblems(row(date, undefined, { own: false })), ['Required']);
    assert.deepEqual(fields.fieldProblems(row(date, 'March')), ['Write a date as yyyy, yyyy-mm or yyyy-mm-dd']);
    assert.deepEqual(fields.fieldProblems(row({ ...date, pattern: undefined }, '1938-3-x')), ['Write a date as yyyy, yyyy-mm or yyyy-mm-dd']);
    assert.deepEqual(fields.fieldProblems(row(date, '1938-03')), []);
    assert.deepEqual(fields.fieldProblems(row(date, undefined, { own: false, inherited: '1938' })), []);
    const choice = { name: 'Level', kind: 'choice', required: false, nullable: true, options: ['a'] };
    assert.deepEqual(fields.fieldProblems(row(choice, 'b')), ['Not one of the choices']);
    assert.deepEqual(fields.fieldProblems(row({ name: 'N', kind: 'text', minLength: 3 }, 'ab')), ['At least 3 characters']);
});

test('fields: new fields go before content and metadata', () => {
    const text = 'title: T\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n';
    assert.equal(fields.blockFields.write(text, { A: 1 }), 'title: T\nfields:\n  A: 1\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n');
    assert.equal(fields.blockFields.write('title: T\n', { A: 1 }), 'title: T\nfields:\n  A: 1\n');
});

test('fields: as in JSON Schema, a required field that may be null may be empty, but must be written', () => {
    const optionalDate = { name: 'StartDate', kind: 'date', nullable: true };
    const row = (descriptor, extra) => ({ descriptor, kind: descriptor.kind, own: true, ...extra });
    const required = { ...optionalDate, required: true };
    assert.equal(fields.needsValue(required), false);
    assert.equal(fields.needsValue({ ...required, nullable: false }), true);
    assert.deepEqual(fields.fieldProblems(row(required, { value: null })), []);
    assert.deepEqual(fields.fieldProblems(row(required, { own: false, inherited: null })), []);
    assert.deepEqual(fields.fieldProblems(row(required, { own: false })), ['Required, though it may be empty (written “StartDate:”)']);
    assert.deepEqual(fields.fieldProblems(row({ ...optionalDate, required: false }, { own: false })), []);
    assert.deepEqual(fields.fieldProblems(row({ ...optionalDate, required: false }, { value: '' })), ['Empty text isn’t a date: write one, or remove the field']);
    assert.deepEqual(fields.fieldProblems(row({ name: 'Title', kind: 'text', required: false, nullable: false }, { value: null })), ['Needs a value, or remove the field']);
});

test('fields: a block\'s fields are rewritten alone, other keys and comments as written', () => {
    const text = 'type: employment\n# a comment\nfields:\n  FormalName: Old\ncontent:\n  - "x" # kept\n';
    const written = fields.blockFields.write(text, { FormalName: 'New', EndDate: null });
    assert.equal(written, 'type: employment\n# a comment\nfields:\n  FormalName: New\n  EndDate:\ncontent:\n  - "x" # kept\n');
    assert.equal(fields.blockFields.write(written, undefined), 'type: employment\n# a comment\ncontent:\n  - "x" # kept\n');
    assert.equal(fields.blockFields.line(written), 2);
});

test('fields: a page entry\'s fields are rewritten alone', () => {
    const page = [
        'type: cv',
        'sections:',
        '  - title: A',
        '    blocks:',
        '      - use: "[[a.icv]]"',
        '        content:',
        '          - "x"',
        '      - type: award',
        '        fields:',
        '          EventDate: "2020"',
        '',
    ].join('\n');
    const first = fields.entryFields(0, 0).write(page, { Location: null });
    assert.match(first, /- use: "\[\[a\.icv\]\]"\n {8}fields:\n {10}Location:\n {8}content:\n {10}- "x"\n/);
    const second = fields.entryFields(0, 1).write(page, { EventDate: '2021' });
    assert.match(second, / {8}fields:\n {10}EventDate: "2021"\n/);
    assert.deepEqual(fields.entryFields(0, 2).read(page), { problem: 'This entry is no longer on the page.' });
    assert.match(fields.entryFields(0, 0).read('sections: [[').problem, /Fields view/);
});

test('fields: the page\'s picker says what each entry has of its own', () => {
    assert.equal(fields.entryFieldsState({ use: '[[a.icv]]' }), 'inherited');
    assert.equal(fields.entryFieldsState({ use: '[[a.icv]]', fields: { A: 1, B: 2 } }), '2 own fields');
    assert.equal(fields.entryFieldsState({ type: 'award' }), 'in this page');
    assert.equal(fields.entryFieldsState({ raw: 'x' }), 'Markdown');
});
