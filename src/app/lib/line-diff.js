// No imports: the app loads this file in the browser too, as /line-diff.js.

// Above this many pairs of items, the changed middle is shown as removed then added instead of matched.
const MAX_MATCHED_PAIRS = 4_000_000;

function splitLines(text) {
    const trimmed = String(text ?? '').replace(/\r?\n$/, '');
    return trimmed === '' ? [] : trimmed.split(/\r?\n/);
}

/** The longest common subsequence of two lists of strings, as `same`, `removed` and `added` steps; removals come first. */
export function matchItems(before, after) {
    if (before.length * after.length > MAX_MATCHED_PAIRS) {
        return [...before.map(() => 'removed'), ...after.map(() => 'added')];
    }
    const width = after.length + 1;
    const common = new Uint32Array((before.length + 1) * width);
    for (let i = before.length - 1; i >= 0; i--) {
        for (let j = after.length - 1; j >= 0; j--) {
            common[i * width + j] = before[i] === after[j]
                ? common[(i + 1) * width + j + 1] + 1
                : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
        }
    }
    const steps = [];
    let i = 0;
    let j = 0;
    while (i < before.length || j < after.length) {
        if (i < before.length && j < after.length && before[i] === after[j]) {
            steps.push('same');
            i++;
            j++;
        } else if (j >= after.length || (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) {
            steps.push('removed');
            i++;
        } else {
            steps.push('added');
            j++;
        }
    }
    return steps;
}

/**
 * The lines of two texts in order, each as `{kind, text, before, after}`:
 * `kind` is `same`, `removed` or `added`, and `before` and `after` are its
 * 1-based line numbers in each text, null in the text that lacks it.
 */
export function diffLines(beforeText, afterText) {
    const before = splitLines(beforeText);
    const after = splitLines(afterText);
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) {
        head++;
    }
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head
        && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
        tail++;
    }
    const middle = matchItems(before.slice(head, before.length - tail), after.slice(head, after.length - tail));
    const steps = [...Array(head).fill('same'), ...middle, ...Array(tail).fill('same')];
    const lines = [];
    let i = 0;
    let j = 0;
    for (const kind of steps) {
        if (kind === 'added') {
            lines.push({ kind, text: after[j], before: null, after: ++j });
        } else if (kind === 'removed') {
            lines.push({ kind, text: before[i], before: ++i, after: null });
        } else {
            lines.push({ kind, text: before[i], before: ++i, after: ++j });
        }
    }
    return lines;
}

/**
 * A diff with long runs of unchanged lines folded into `{kind: 'skipped', count}`,
 * keeping `context` unchanged lines next to each change.
 */
export function foldUnchanged(lines, context = 3) {
    const rows = [];
    let start = 0;
    while (start < lines.length) {
        let end = start;
        while (end < lines.length && lines[end].kind === lines[start].kind) {
            end++;
        }
        const run = lines.slice(start, end);
        const kept = (start > 0 ? context : 0) + (end < lines.length ? context : 0);
        // Folding a single line would take as much room as showing it.
        if (run[0].kind === 'same' && run.length > kept + 1) {
            const head = start > 0 ? context : 0;
            const tail = end < lines.length ? context : 0;
            rows.push(...run.slice(0, head), { kind: 'skipped', count: run.length - head - tail }, ...run.slice(run.length - tail));
        } else {
            rows.push(...run);
        }
        start = end;
    }
    return rows;
}

/**
 * Diff rows (as from foldUnchanged) side by side: `{before, after}` with the
 * line on each side, or null where that side has none. Removed and added
 * lines between two unchanged ones are paired in order; `skipped` rows stay as they are.
 */
export function sideBySide(rows) {
    const paired = [];
    let removed = [];
    let added = [];
    const pairChanges = () => {
        for (let i = 0; i < Math.max(removed.length, added.length); i++) {
            paired.push({ before: removed[i] ?? null, after: added[i] ?? null });
        }
        removed = [];
        added = [];
    };
    for (const row of rows) {
        if (row.kind === 'removed') {
            removed.push(row);
        } else if (row.kind === 'added') {
            added.push(row);
        } else {
            pairChanges();
            paired.push(row.kind === 'skipped' ? row : { before: row, after: row });
        }
    }
    pairChanges();
    return paired;
}

// Words, runs of spaces, and single punctuation marks, so that a changed word does not take its neighbours along.
const TOKEN = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

const isSpace = token => /^\s/.test(token);

/** Joins neighbouring pieces that are both changed or both unchanged. */
function joined(pieces) {
    const result = [];
    for (const piece of pieces) {
        const last = result.at(-1);
        if (last && last.changed === piece.changed) last.text += piece.text;
        else result.push({ ...piece });
    }
    return result;
}

/** One side's pieces; spaces between two changed tokens count as changed, so one edit reads as one highlight. */
function piecesOf(tokens, changed) {
    return joined(tokens.map((text, k) => ({
        text,
        changed: changed[k] || (isSpace(text) && changed[k - 1] === true && changed[k + 1] === true),
    })));
}

/**
 * What changed between a removed line and the added line paired with it, word by word:
 * `{before, after}`, each a list of `{text, changed}` pieces that together make its line.
 * Null when fewer than half the words are common, so the lines are not edits of each other.
 */
export function changedWords(beforeText, afterText) {
    const before = beforeText.match(TOKEN) ?? [];
    const after = afterText.match(TOKEN) ?? [];
    const steps = matchItems(before, after);
    const beforeChanged = [];
    const afterChanged = [];
    let commonWords = 0;
    let i = 0;
    for (const step of steps) {
        if (step === 'same' && !isSpace(before[i])) commonWords++;
        if (step !== 'added') beforeChanged.push(step === 'removed');
        if (step !== 'removed') afterChanged.push(step === 'added');
        if (step !== 'added') i++;
    }
    const words = Math.max(before.filter(t => !isSpace(t)).length, after.filter(t => !isSpace(t)).length);
    if (commonWords * 2 < words) return null;
    return { before: piecesOf(before, beforeChanged), after: piecesOf(after, afterChanged) };
}
