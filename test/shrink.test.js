import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shrinkToPages, sizesAt, startingSizes } from '../src/app/lib/shrink.js';

const DEFAULT_START = { margin: '13mm 15mm 12mm 15mm', fontSize: '10pt', lineHeight: 1.25, sectionGap: '5mm', blockGap: '2.5mm' };

test('a page starts from its first sheet\'s margins and the sizes its theme sets and uses', () => {
    const size = (value, moves = true) => ({ value, moves });
    const layout = {
        pageMargin: '13mm 15mm 12mm 15mm',
        sizes: { fontSize: size('10pt'), lineHeight: size('1.25'), margin: size('13mm 15mm 12mm', false), sectionGap: size('5mm'), blockGap: size('2.5mm') },
    };
    assert.deepEqual(startingSizes(layout), DEFAULT_START);
    const plain = { pageMargin: '15mm 15mm 15mm 15mm', sizes: { fontSize: size('', false), lineHeight: size('normal'), blockGap: size('1mm', false) } };
    assert.deepEqual(startingSizes(plain), { margin: '15mm 15mm 15mm 15mm' });
    assert.deepEqual(startingSizes({ pageMargin: null, sizes: { fontSize: size('calc(1rem + 1pt)') } }), {});
});

test('the gaps give way first, then the margins, the line height, and the font size last', () => {
    assert.deepEqual(sizesAt(DEFAULT_START, 0), {});
    assert.deepEqual(sizesAt(DEFAULT_START, 0.125), { sectionGap: '3.8mm', blockGap: '1.9mm' });
    assert.deepEqual(sizesAt(DEFAULT_START, 0.25), { sectionGap: '2.5mm', blockGap: '1.3mm' });
    assert.deepEqual(sizesAt(DEFAULT_START, 0.5), { sectionGap: '2.5mm', blockGap: '1.3mm', margin: '10mm' });
    assert.deepEqual(sizesAt(DEFAULT_START, 1), { sectionGap: '2.5mm', blockGap: '1.3mm', margin: '10mm', lineHeight: 1.15, fontSize: '9pt' });
});

test('sizes keep their own units, and never grow from under their floors', () => {
    const modern = { margin: '14mm 16mm 14mm 16mm', fontSize: '10pt', lineHeight: 1.45, sectionGap: '1.1rem', blockGap: '0.7rem' };
    assert.deepEqual(sizesAt(modern, 0.375), { sectionGap: '0.55rem', blockGap: '0.35rem', margin: '12mm 13mm 12mm 13mm' });
    const small = { margin: '8mm 20mm', fontSize: '8pt', lineHeight: 1.1 };
    assert.deepEqual(sizesAt({ ...small, margin: '8mm 20mm 8mm 20mm' }, 1), { margin: '8mm 10mm 8mm 10mm' });
    assert.deepEqual(sizesAt({ fontSize: '16px' }, 1), { fontSize: '12px' });
});

test('rounding never takes a size below its floor', () => {
    assert.deepEqual(sizesAt({ margin: '0.75in 0.75in 0.75in 0.75in' }, 1), { margin: '0.4in' }, '10mm is 0.3937in: 0.39in would be under it');
    assert.deepEqual(sizesAt({ margin: '4pc 4pc 4pc 4pc' }, 1), { margin: '2.37pc' }, '10mm is 2.362pc');
    assert.deepEqual(sizesAt({ margin: '20mm 20mm 20mm 20mm' }, 1), { margin: '10mm' }, 'a floor that rounds to itself stays');
});

test('shrinking finds the least density that fits, within about three percent', async () => {
    const GRID = [...Array(33).keys()].map(i => i / 32);
    const densityOf = sizes => GRID.find(d => JSON.stringify(sizesAt(DEFAULT_START, d)) === JSON.stringify(sizes));
    const countPages = async sizes => (densityOf(sizes) < 0.6 ? 2 : 1);
    const steps = [];
    const shrunk = await shrinkToPages({ target: 1, start: DEFAULT_START, startPages: 2, countPages, onStep: (done, total) => steps.push(`${done}/${total}`) });
    assert.equal(shrunk.result, 'fits');
    assert.equal(shrunk.pages, 1);
    const { fitPages, ...sizes } = shrunk.adjust;
    const found = densityOf(sizes);
    assert.ok(found >= 0.6 && found <= 0.6 + 1 / 32, `found ${found}`);
    assert.equal(fitPages, 1);
    assert.equal(shrunk.adjust.margin, '10mm');
    assert.ok(shrunk.adjust.lineHeight < 1.25 && !shrunk.adjust.fontSize, 'the line height has begun to give way, the font size not yet');
    assert.deepEqual(steps, ['1/6', '2/6', '3/6', '4/6', '5/6', '6/6']);
});

test('a page that fits already needs nothing, and one that cannot fit is left as it is, with the smallest sizes to tune from', async () => {
    const never = () => assert.fail('no layout needed');
    assert.deepEqual(await shrinkToPages({ target: 2, start: DEFAULT_START, startPages: 2, countPages: never }), { result: 'fitsAlready', pages: 2, adjust: null });
    assert.deepEqual(await shrinkToPages({ target: 1, start: DEFAULT_START, startPages: 4, countPages: async () => 3 }), {
        result: 'cannot', pages: 3, adjust: null, smallest: { fitPages: 1, ...sizesAt(DEFAULT_START, 1) },
    });
});

test('a layout that fails once a fit is known keeps the least shrinking that fitted; one before then rejects', async () => {
    let calls = 0;
    const failsOnThird = async () => {
        calls++;
        if (calls === 3) {
            throw new Error('the page was not laid out in time');
        }
        return 1;
    };
    const shrunk = await shrinkToPages({ target: 1, start: DEFAULT_START, startPages: 2, countPages: failsOnThird });
    assert.equal(calls, 3, 'no layout after the failure');
    assert.equal(shrunk.result, 'fits');
    assert.equal(shrunk.stoppedEarly, 'the page was not laid out in time');
    assert.deepEqual(shrunk.adjust, { fitPages: 1, ...sizesAt(DEFAULT_START, 0.5) });

    const failsAtOnce = async () => {
        throw new Error('no layout');
    };
    await assert.rejects(shrinkToPages({ target: 1, start: DEFAULT_START, startPages: 2, countPages: failsAtOnce }), /no layout/);
});
