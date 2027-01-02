import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAppModules } from './helpers.js';

const { form } = await loadAppModules();

test('form: written as YAML lines, empty values as "Name:"', () => {
    assert.deepEqual(form.fieldsLines({ FormalName: 'Speedwagon', EndDate: null, Year: 5 }), [
        'fields:', '  FormalName: Speedwagon', '  EndDate:', '  Year: 5',
    ]);
    assert.deepEqual(form.fieldsLines({}), ['fields: {}']);
    assert.deepEqual(form.fieldsLines(undefined), []);
});

test('form: a field keeps its place, and a new one goes where the schema puts it', () => {
    const order = ['FormalName', 'Position', 'StartDate', 'EndDate'];
    assert.deepEqual(Object.keys(form.withField({ StartDate: 'a', FormalName: 'b' }, 'FormalName', 'c', order)), ['StartDate', 'FormalName']);
    assert.deepEqual(Object.keys(form.withField({ FormalName: 'a', StartDate: 'b', Other: 1 }, 'Position', 'p', order)), ['FormalName', 'Position', 'StartDate', 'Other']);
    assert.deepEqual(Object.keys(form.withField({ FormalName: 'a', Other: 1 }, 'EndDate', null, order)), ['FormalName', 'EndDate', 'Other']);
    assert.deepEqual(Object.keys(form.withField({ Other: 1 }, 'New', 2, order)), ['Other', 'New']);
    assert.deepEqual(form.withField({ A: 1, B: 2 }, 'A', undefined), { B: 2 });
});

test('form: what is typed keeps the value as written while it shows it, and empty is null whatever the schema', () => {
    const text = { kind: 'text', nullable: true };
    assert.equal(form.valueFromInput('5', text, 5), 5);
    assert.equal(form.valueFromInput('', text, ''), null, '"" typed in, then emptied again, is null');
    assert.equal(form.valueFromInput('', text, 'was'), null);
    assert.equal(form.valueFromInput('', { kind: 'text', nullable: false }, 'was'), null, 'the schema does not decide');
    assert.equal(form.valueFromInput('', text, undefined), undefined, 'a field that was not written is not written again');
    assert.equal(form.valueFromInput('2020', text, undefined), '2020');
});

test('form: an emptied list item is empty text, whether it was written or just added', () => {
    const numbers = { numbers: 'also' };
    assert.equal(form.itemFromInput('', numbers, 'was'), '');
    assert.equal(form.itemFromInput('', numbers, undefined), '');
    assert.equal(form.itemFromInput('7', numbers, undefined), 7);
    assert.equal(form.itemFromInput('007', numbers, '007'), '007');
});

test('form: a plain number is a number where the schema takes numbers, and anything else is kept as typed', () => {
    const textOnly = { kind: 'text', nullable: true };
    const also = { ...textOnly, numbers: 'also' };
    const only = { ...textOnly, numbers: 'only' };
    assert.equal(form.valueFromInput('2020', textOnly, undefined), '2020', 'a field that takes only text');
    assert.equal(form.valueFromInput('2020', also, undefined), 2020, 'as the Raw view reads it');
    assert.equal(form.valueFromInput('007', also, undefined), '007', 'which the Raw view would read as 7');
    assert.equal(form.valueFromInput('1.5', only, undefined), 1.5);
    assert.equal(form.valueFromInput('0x10', only, undefined), '0x10', 'kept, to be flagged, not read as 16');
    assert.equal(form.valueFromInput('5', also, '5'), '5', 'text left alone stays text');
});

test('form: numbers are checked as the schema asks', () => {
    const row = (descriptor, value) => ({ descriptor: { name: 'N', kind: 'text', required: false, nullable: true, ...descriptor }, kind: 'text', own: true, value });
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only' }, '0x10')), ['Write a number, such as 12 or 1.5']);
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', minimum: 1900 }, '1999')), [], '"1999", written quoted, is read as a number');
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', integer: true }, 1.5)), ['Write a whole number']);
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', minimum: 1900 }, 1850)), ['At least 1900']);
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', exclusiveMaximum: 1 }, 1)), ['Less than 1']);
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', multipleOf: 0.1 }, 0.3)), [], 'decimal steps, near enough');
    assert.deepEqual(form.fieldProblems(row({ numbers: 'only', multipleOf: 5 }, 12)), ['A multiple of 5']);
    assert.deepEqual(form.fieldProblems(row({ numbers: 'also', minimum: 3, minLength: 5 }, 'abc')), ['At least 5 characters'], 'text gets the text checks');
    assert.deepEqual(form.fieldProblems(row({ numbers: 'also', minimum: 3, minLength: 5 }, 2)), ['At least 3'], 'a number the number checks');
});

test('form: only an input holding empty text is marked, as "empty"', () => {
    assert.equal(form.placeholderOf('', 'text'), 'empty');
    assert.equal(form.placeholderOf('', 'date'), 'empty');
    assert.equal(form.placeholderOf(null, 'text'), '');
    assert.equal(form.placeholderOf(undefined, 'text'), '');
    assert.equal(form.placeholderOf(null, 'date'), 'yyyy-mm-dd');
});

test('form: rows list the schema fields, then the others, with what each inherits', () => {
    const described = { fields: [{ name: 'FormalName', kind: 'text', required: true, nullable: false }, { name: 'Remote', kind: 'toggle', required: false, nullable: false }], open: true };
    const rows = form.fieldRows(described, { Remote: 'yes', Extra: { a: 1 } }, { FormalName: 'Base', Note: 'n' });
    assert.deepEqual(rows.map(row => [row.name, row.listed, row.own, row.inherited, row.kind]), [
        ['FormalName', true, false, 'Base', 'text'],
        ['Remote', true, true, undefined, 'raw'],
        ['Extra', false, true, undefined, 'raw'],
        ['Note', false, false, 'n', 'text'],
    ]);
});

test('form: a list field takes an array of text, and anything else is left to the Raw view', () => {
    const described = { fields: [{ name: 'Tags', kind: 'list', required: false, nullable: false }], open: true };
    const kindOf = value => form.fieldRows(described, { Tags: value }, undefined)[0].kind;
    assert.equal(kindOf(['a', 2]), 'list');
    assert.equal(kindOf([]), 'list');
    assert.equal(kindOf([{ a: 1 }]), 'raw');
    assert.equal(kindOf('a'), 'raw');
    assert.equal(form.fieldRows(described, {}, undefined)[0].kind, 'list');
});

test('form: problems a field shows from its own schema', () => {
    const date = { name: 'StartDate', kind: 'date', required: true, nullable: false, pattern: '^\\d{4}(-\\d{1,2}(-\\d{1,2})?)?$' };
    const row = (descriptor, value, extra = {}) => ({ descriptor, own: true, value, kind: descriptor.kind, ...extra });
    assert.deepEqual(form.fieldProblems(row(date, '')), ['Required']);
    assert.deepEqual(form.fieldProblems(row(date, null)), ['Required']);
    assert.deepEqual(form.fieldProblems(row(date, undefined, { own: false })), ['Required']);
    assert.deepEqual(form.fieldProblems(row(date, 'March')), ['Write a date as yyyy, yyyy-mm or yyyy-mm-dd']);
    assert.deepEqual(form.fieldProblems(row({ ...date, pattern: undefined }, '1938-3-x')), ['Write a date as yyyy, yyyy-mm or yyyy-mm-dd']);
    assert.deepEqual(form.fieldProblems(row(date, '1938-03')), []);
    assert.deepEqual(form.fieldProblems(row(date, undefined, { own: false, inherited: '1938' })), []);
    const choice = { name: 'Level', kind: 'choice', required: false, nullable: true, options: ['a'] };
    assert.deepEqual(form.fieldProblems(row(choice, 'b')), ['Not one of the choices']);
    assert.deepEqual(form.fieldProblems(row({ name: 'N', kind: 'text', minLength: 3 }, 'ab')), ['At least 3 characters']);
});

test('form: new fields go before content and metadata', () => {
    const text = 'title: T\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n';
    assert.equal(form.blockFields.write(text, { A: 1 }), 'title: T\nfields:\n  A: 1\n# about content\ncontent:\n  - x\nmetadata:\n  created: "now"\n');
    assert.equal(form.blockFields.write('title: T\n', { A: 1 }), 'title: T\nfields:\n  A: 1\n');
});

test('form: as in JSON Schema, a required field that may be null may be empty, but must be written', () => {
    const optionalDate = { name: 'StartDate', kind: 'date', nullable: true };
    const row = (descriptor, extra) => ({ descriptor, kind: descriptor.kind, own: true, ...extra });
    const required = { ...optionalDate, required: true };
    assert.equal(form.needsValue(required), false);
    assert.equal(form.needsValue({ ...required, nullable: false }), true);
    assert.deepEqual(form.fieldProblems(row(required, { value: null })), []);
    assert.deepEqual(form.fieldProblems(row(required, { own: false, inherited: null })), []);
    assert.deepEqual(form.fieldProblems(row(required, { own: false })), ['Required, though it may be empty (written “StartDate:”)']);
    assert.deepEqual(form.fieldProblems(row({ ...optionalDate, required: false }, { own: false })), []);
    assert.deepEqual(form.fieldProblems(row({ ...optionalDate, required: false }, { value: '' })), ['Empty text isn’t a date: write one, or remove the field']);
    assert.deepEqual(form.fieldProblems(row({ name: 'Title', kind: 'text', required: false, nullable: false }, { value: null })), ['Needs a value, or remove the field']);
});

test('form: a block\'s fields are rewritten alone, other keys and comments as written', () => {
    const text = 'type: employment\n# a comment\nfields:\n  FormalName: Old\ncontent:\n  - "x" # kept\n';
    const written = form.blockFields.write(text, { FormalName: 'New', EndDate: null });
    assert.equal(written, 'type: employment\n# a comment\nfields:\n  FormalName: New\n  EndDate:\ncontent:\n  - "x" # kept\n');
    assert.equal(form.blockFields.write(written, undefined), 'type: employment\n# a comment\ncontent:\n  - "x" # kept\n');
    assert.equal(form.blockFields.line(written), 2);
});

test('form: a page entry\'s fields are rewritten alone', () => {
    const page = [
        'type: _cv',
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
    const first = form.entryFields(0, 0).write(page, { Location: null });
    assert.match(first, /- use: "\[\[a\.icv\]\]"\n {8}fields:\n {10}Location:\n {8}content:\n {10}- "x"\n/);
    const second = form.entryFields(0, 1).write(page, { EventDate: '2021' });
    assert.match(second, / {8}fields:\n {10}EventDate: "2021"\n/);
    assert.deepEqual(form.entryFields(0, 2).read(page), { problem: 'This entry is no longer on the page.' });
    assert.match(form.entryFields(0, 0).read('sections: [[').problem, /Fields view/);
});

test('form: only the fields that changed are rewritten, the others and comments as written', () => {
    const written = ['fields:', '  Phone: 007', '  # keep: confirmed with HR', '  Version: 1.50', '  Employer: Old', '  Big: 12345678901234567890'];
    const data = { Phone: 7, Version: 1.5, Employer: 'Old', Big: 12345678901234567890 };
    assert.deepEqual(form.fieldsLines({ ...data, Employer: 'New' }, written), written.with(4, '  Employer: New'));
    assert.deepEqual(form.fieldsLines(form.withField({ ...data }, 'Start', null, ['Phone', 'Start', 'Version']), written),
        ['fields:', '  Phone: 007', '  Start:', '  # keep: confirmed with HR', '  Version: 1.50', '  Employer: Old', '  Big: 12345678901234567890'],
        'a new field goes where it is in the mapping, before the comment of the field after it');
    const { Version, ...withoutVersion } = data;
    assert.deepEqual(form.fieldsLines(withoutVersion, written), written.toSpliced(3, 1), 'a removed field leaves the comment above it');
    assert.deepEqual(form.fieldsLines({ A: 2 }, ['fields: { A: 1 }']), ['fields:', '  A: 2'], 'written inline, the mapping is written anew');
    assert.deepEqual(form.fieldsLines({}, written), ['fields: {}']);
});

test('form: a page entry\'s fields keep what did not change', () => {
    const page = 'type: _cv\nsections:\n  - blocks:\n      - type: award\n        fields:\n          Code: 0x10\n          Title: Old\n';
    assert.equal(form.entryFields(0, 0).write(page, { Code: 16, Title: 'New' }),
        'type: _cv\nsections:\n  - blocks:\n      - type: award\n        fields:\n          Code: 0x10\n          Title: New\n');
});

test('form: the page\'s picker says what each entry has of its own', () => {
    assert.equal(form.entryFieldsState({ use: '[[a.icv]]' }), 'inherited');
    assert.equal(form.entryFieldsState({ use: '[[a.icv]]', fields: { A: 1, B: 2 } }), '2 own fields');
    assert.equal(form.entryFieldsState({ type: 'award' }), 'in this page');
    assert.equal(form.entryFieldsState({ raw: 'x' }), 'Markdown');
});

test('form: a page\'s details are its title, language, remarks and theme, those written', () => {
    assert.deepEqual(form.pageDetailsOf({ type: '_cv', title: 'T', lang: 'en', options: { icv: { theme: 'default', accent: 1 } }, sections: [] }),
        { title: 'T', lang: 'en', theme: 'default' });
    assert.deepEqual(form.pageDetailsOf({ type: '_cv', remarks: null, options: 'odd' }), { remarks: null }, 'a theme under options that are not a mapping is left alone');
});

test('form: a page\'s details are rewritten key by key, other keys and comments as written', () => {
    const page = 'type: _cv\ntitle: Old # kept?\nlang: en\noptions:\n  icv:\n    theme: default\n  accent: red # an option\nsections: [] # none yet\n';
    const write = details => form.pageDetails.write(page, { ...form.pageDetails.fieldsOf(form.pageDetails.read(page).data), ...details });
    assert.equal(write({ title: 'New' }), 'type: _cv\ntitle: New\nlang: en\noptions:\n  icv:\n    theme: default\n  accent: red # an option\nsections: [] # none yet\n');
    assert.equal(write({ theme: 'parody' }), 'type: _cv\ntitle: Old # kept?\nlang: en\noptions:\n  icv:\n    theme: parody\n  accent: red\nsections: [] # none yet\n',
        'the theme rewrites options alone');
    assert.equal(write({ theme: undefined }), 'type: _cv\ntitle: Old # kept?\nlang: en\noptions:\n  accent: red\nsections: [] # none yet\n');
    assert.equal(form.pageDetails.write('type: _cv\noptions:\n  icv:\n    theme: default\nsections: []\n', {}), 'type: _cv\nsections: []\n', 'options left empty are taken out');
    assert.equal(form.pageDetails.write('type: _cv\noptions:\n  icv:\n    theme: default\n    compact: true\nsections: []\n', {}), 'type: _cv\noptions:\n  icv:\n    compact: true\nsections: []\n', 'other options under icv are kept');
    assert.equal(form.pageDetails.write('type: _cv\nsections: []\n', { remarks: 'Two\nlines', lang: 'fr' }), 'type: _cv\nlang: fr\nremarks: |-\n  Two\n  lines\nsections: []\n',
        'new keys go in the page\'s key order');
    let edited = 'type: _cv\nsections: []\n';
    for (const remarks of ['Notes\n# shortlisted firms', 'Notes!\n# shortlisted firms', 'Notes!!\n# shortlisted firms']) {
        edited = form.pageDetails.write(edited, { remarks });
    }
    assert.equal(edited, 'type: _cv\nremarks: |-\n  Notes!!\n  # shortlisted firms\nsections: []\n', 'a last line starting with # is not left behind');
    assert.equal(form.pageDetails.write('type: _cv\nsections: []\n', { theme: 'parody' }), 'type: _cv\noptions:\n  icv:\n    theme: parody\nsections: []\n');
});

test('form: a page\'s details are taken out when emptied, and the theme is one of those for the page', () => {
    const { fields, open } = form.pageDescriptors({ themes: [{ id: 'default', name: 'Default' }, { id: 'parody', name: 'Parody' }], defaultTheme: 'default', defaultLang: 'en' });
    assert.equal(open, false);
    assert.deepEqual(fields.map(d => [d.name, d.kind]), [['title', 'text'], ['lang', 'text'], ['remarks', 'note'], ['theme', 'choice']]);
    const theme = fields.find(d => d.name === 'theme');
    assert.deepEqual([theme.options, theme.optionLabels, theme.description], [['default', 'parody'], ['Default', 'Parody'], 'Empty: Default, the app’s default']);
    assert.equal(form.valueFromInput('', fields[0], 'Old'), undefined, 'an emptied title is taken out, not written "title:"');
    assert.equal(form.valueFromInput('', { kind: 'text' }, 'Old'), null, 'an emptied field is still written empty');
});

test("form: a page's own sizes are read from options.icv.adjust, and written there with its other options kept", () => {
    const text = 'type: _cv\ntitle: CV\noptions:\n  icv:\n    theme: modern\n  accent: red\nsections: []\n';
    assert.equal(form.pageAdjustOf(text), null);
    const shrunk = form.withPageAdjust(text, { fitPages: 1, fontSize: '9.5pt' });
    assert.equal(shrunk, 'type: _cv\ntitle: CV\noptions:\n  icv:\n    theme: modern\n    adjust:\n      fitPages: 1\n      fontSize: 9.5pt\n  accent: red\nsections: []\n');
    assert.deepEqual(form.pageAdjustOf(shrunk), { fitPages: 1, fontSize: '9.5pt' });
    assert.equal(form.withPageAdjust(shrunk, null), text);
    assert.equal(form.withPageAdjust('type: _cv\noptions:\n  icv:\n    adjust: {margin: 10mm}\nsections: []\n', null), 'type: _cv\nsections: []\n', 'options left empty are taken out');
    assert.equal(form.withPageAdjust('type: _cv\nsections: []\n', { margin: '10mm' }), 'type: _cv\noptions:\n  icv:\n    adjust:\n      margin: 10mm\nsections: []\n');
    assert.equal(form.withPageAdjust('type: _cv\noptions: [a]\n', { margin: '10mm' }), null);
    assert.equal(form.withPageAdjust('type: [', { margin: '10mm' }), null);
    assert.equal(form.pageAdjustOf('type: ['), null);
});
