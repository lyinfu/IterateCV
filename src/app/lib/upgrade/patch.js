// An upgrade plan as a patch in git's format, to read in any diff viewer or
// to apply with `git apply` inside the database. Moves of directories are
// listed file by file, as renames. The plan's notes come first, as text
// `git apply` skips.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors.js';
import { matchItems } from '../line-diff.js';
import { planNotes } from './index.js';

const CONTEXT = 3;
const NO_NEWLINE = '\\ No newline at end of file';
// Marks a last line without a newline, so it never matches the same text with one.
const NO_EOL = '\u0000';

/** The plan's changes to the database at `root`, as one patch. */
export async function formatPatch(root, plan) {
    const original = await listFiles(root);
    const files = new Map(original.map(rel => [rel, { origin: rel }]));
    for (const step of plan.steps) {
        for (const change of step.changes) {
            replay(files, change, new Set(original));
        }
    }
    const read = rel => fsp.readFile(path.join(root, rel), 'utf8');
    const kept = new Set([...files.values()].map(file => file.origin));
    const parts = [];
    for (const [rel, file] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
        if (file.origin === null) {
            parts.push(fileDiff({ to: rel, after: file.text }));
        } else if (file.origin !== rel || file.text !== undefined) {
            const before = file.text === undefined ? undefined : await read(file.origin);
            parts.push(fileDiff({ from: file.origin, to: rel, before, after: file.text }));
        }
    }
    for (const rel of original.filter(rel => !kept.has(rel))) {
        parts.push(fileDiff({ from: rel, before: await read(rel) }));
    }
    return notesPreamble(plan) + parts.filter(Boolean).join('');
}

function notesPreamble(plan) {
    const notes = planNotes(plan);
    if (!notes.length) {
        return '';
    }
    return [`Upgrade from format ${plan.from} to ${plan.to}. Check these files:`, ...notes.map(note => `  ${note}`), '', ''].join('\n');
}

// A file is listed under one origin, so a move cannot land where a file is or was.
function replay(files, change, original) {
    if (change.op === 'move') {
        const prefix = `${change.from}/`;
        for (const [rel, file] of [...files]) {
            if (rel === change.from || rel.startsWith(prefix)) {
                const to = change.to + rel.slice(change.from.length);
                if (files.has(to) || original.has(to)) {
                    throw new AppError(`the plan moves ${rel} onto ${to}, which it cannot show as a patch; review it without --as-patch`);
                }
                files.delete(rel);
                files.set(to, file);
            }
        }
    } else if (change.op === 'write') {
        files.set(change.path, { origin: files.get(change.path)?.origin ?? null, text: change.text });
    } else if (change.op === 'delete') {
        files.delete(change.path);
    }
}

async function listFiles(root, relative = '') {
    const files = [];
    for (const entry of await fsp.readdir(path.join(root, relative), { withFileTypes: true })) {
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            files.push(...await listFiles(root, rel));
        } else if (entry.isFile()) {
            files.push(rel);
        }
    }
    return files;
}

/** One file's part of the patch: created (no `from`), deleted (no `to`), renamed, changed, or both. */
function fileDiff({ from, to, before, after }) {
    const a = from ?? to;
    const b = to ?? from;
    const header = [`diff --git a/${a} b/${b}`];
    if (!from) {
        header.push('new file mode 100644');
    } else if (!to) {
        header.push('deleted file mode 100644');
    } else if (from !== to) {
        header.push(`rename from ${from}`, `rename to ${to}`);
    }
    const hunks = !from || !to || after !== undefined ? unifiedHunks(before ?? '', after ?? '') : [];
    if (!hunks.length) {
        return from && to && from === to ? '' : `${header.join('\n')}\n`;
    }
    const names = [from ? `--- a/${from}` : '--- /dev/null', to ? `+++ b/${to}` : '+++ /dev/null'];
    return `${[...header, ...names, ...hunks].join('\n')}\n`;
}

function linesOf(text) {
    if (text === '') {
        return [];
    }
    const lines = text.split('\n');
    if (lines.at(-1) === '') {
        lines.pop();
    } else {
        lines[lines.length - 1] += NO_EOL;
    }
    return lines;
}

function patchLine(mark, line) {
    return line.endsWith(NO_EOL) ? [`${mark}${line.slice(0, -1)}`, NO_NEWLINE] : [`${mark}${line}`];
}

/** The hunks of a unified diff, with three lines of context, as lines without their ends. */
export function unifiedHunks(beforeText, afterText) {
    const before = linesOf(beforeText);
    const after = linesOf(afterText);
    const rows = [];
    let i = 0;
    let j = 0;
    for (const kind of matchItems(before, after)) {
        rows.push({ kind, i, j, line: kind === 'added' ? after[j] : before[i] });
        i += kind === 'added' ? 0 : 1;
        j += kind === 'removed' ? 0 : 1;
    }
    const changed = rows.flatMap((row, n) => (row.kind === 'same' ? [] : [n]));
    const hunks = [];
    for (let k = 0; k < changed.length;) {
        let end = k;
        while (end + 1 < changed.length && changed[end + 1] - changed[end] <= 2 * CONTEXT + 1) {
            end++;
        }
        const first = Math.max(0, changed[k] - CONTEXT);
        const last = Math.min(rows.length - 1, changed[end] + CONTEXT);
        hunks.push(...hunk(rows.slice(first, last + 1)));
        k = end + 1;
    }
    return hunks;
}

function hunk(rows) {
    const beforeCount = rows.filter(r => r.kind !== 'added').length;
    const afterCount = rows.filter(r => r.kind !== 'removed').length;
    const start = (index, count) => (count ? index + 1 : index);
    const range = (index, count) => `${start(index, count)},${count}`;
    const body = rows.flatMap(r => patchLine({ same: ' ', removed: '-', added: '+' }[r.kind], r.line));
    return [`@@ -${range(rows[0].i, beforeCount)} +${range(rows[0].j, afterCount)} @@`, ...body];
}
