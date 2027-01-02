// Database upgrades: each step takes the files of one format to the next.
// They work on raw files, since the store only opens the current format.
//
// A step is {from, to, summary, checks?, plan(root, {source, defaultTheme})},
// where `plan` reads the database at `root` and returns the changes, in the
// order they are applied, without writing. `source` is the database as it was
// before the upgrade started, for what a copy does not keep, such as file
// times; `defaultTheme` is config.yaml's.
//   {op: 'write', path, before, text, note?}   `before` is null for a new file
//   {op: 'move', from, to}              a file or a directory
//   {op: 'delete', path, before}
// Paths are relative to the database root. The runner adds the `db.yaml`
// format bump to each step.
//
// Planning runs every step on a scratch copy, so later steps see what earlier
// ones did and the database is never touched. A database holding symbolic
// links is refused: a copy would keep the links, and so write through them.
// Applying copies the database into a backup folder the user picks, then
// plans and applies each step in place. What the user confirms first is in ./checklist.js.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppError, ConflictError } from '../errors.js';
import { randomSuffix } from '../ids.js';
import { diffLines, foldUnchanged } from '../line-diff.js';
import { DB_FORMAT, readDbInfo } from '../store.js';
import { checklist, findObsidianVault } from './checklist.js';
import { FORMAT_2 } from './format-2.js';
import { FORMAT_3 } from './format-3.js';

export const UPGRADES = [FORMAT_2, FORMAT_3];

/** The steps from `format` to `target`, in order; throws when one is missing. */
export function stepsBetween(format, target, upgrades) {
    if (format > target) {
        throw new AppError(`the database is format ${format}, newer than this app supports (${target})`);
    }
    const steps = [];
    for (let at = format; at < target; at++) {
        const step = upgrades.find(u => u.from === at);
        if (!step || step.to !== at + 1) {
            throw new AppError(`no upgrade from format ${at} to ${at + 1}`);
        }
        steps.push(step);
    }
    return steps;
}

/** What upgrading would change, step by step. Nothing in `root` is written. */
export async function planUpgrade(root, { upgrades = UPGRADES, target = DB_FORMAT, defaultTheme } = {}) {
    root = await realDatabase(root);
    const { format } = await readDbInfo(root);
    const steps = stepsBetween(format, target, upgrades);
    if (!steps.length) {
        return { from: format, to: target, steps: [] };
    }
    const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-upgrade-'));
    const copy = path.join(scratch, 'db');
    try {
        await copyDatabase(root, copy);
        return { from: format, to: target, steps: await runSteps(copy, steps, { source: root, defaultTheme }) };
    } finally {
        await fsp.rm(scratch, { recursive: true, force: true });
    }
}

/** What the user confirms before applying, with the vault holding the database when one is found. */
export async function upgradeChecklist(root, { upgrades = UPGRADES, target = DB_FORMAT, backup } = {}) {
    root = await realDatabase(root);
    const { format } = await readDbInfo(root);
    return checklist({
        root,
        backupParent: backup ? path.resolve(backup) : null,
        vault: findObsidianVault(root),
        steps: stepsBetween(format, target, upgrades),
    });
}

/**
 * Copies the database into a new folder inside `backup` (named after the
 * database, the format and the date), then upgrades it in place.
 */
export async function applyUpgrade(root, { upgrades = UPGRADES, target = DB_FORMAT, backup, defaultTheme } = {}) {
    root = await realDatabase(root);
    const { format } = await readDbInfo(root);
    const steps = stepsBetween(format, target, upgrades);
    if (!steps.length) {
        return { from: format, to: target, steps: [], backup: null };
    }
    const backupDir = await newBackupDir(root, backup, format);
    await copyDatabase(root, backupDir);
    try {
        return { from: format, to: target, steps: await runSteps(root, steps, { source: root, defaultTheme }), backup: backupDir };
    } catch (e) {
        throw new AppError(`${e.message}. The database may be partly upgraded; the backup is in ${backupDir}`, e.status ?? 500);
    }
}

async function runSteps(root, steps, context) {
    const done = [];
    for (const step of steps) {
        const changes = [...await step.plan(root, context), await formatBump(root, step.to)];
        // Every path is checked before anything is written, so a step is not left half applied.
        changes.flatMap(change => (change.op === 'move' ? [change.from, change.to] : [change.path])).forEach(rel => resolveInside(root, rel));
        for (const change of changes) {
            await applyChange(root, change);
        }
        done.push({ from: step.from, to: step.to, summary: step.summary, changes });
    }
    return done;
}

async function formatBump(root, to) {
    const { text } = await readDbInfo(root);
    // A comment after the number is kept.
    const formatLine = /^(format:[ \t]*)\d+(?=[ \t]*(?:#.*)?$)/m;
    if (!formatLine.test(text)) {
        throw new AppError('db.yaml: no "format: <number>" line to update');
    }
    return { op: 'write', path: 'db.yaml', before: text, text: text.replace(formatLine, `$1${to}`) };
}

function resolveInside(root, relative) {
    const full = path.resolve(root, relative);
    if (!full.startsWith(root + path.sep)) {
        throw new AppError(`${relative} is outside the database`);
    }
    return full;
}

async function readIfExists(file) {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch (e) {
        if (e.code === 'ENOENT') {
            return null;
        }
        throw e;
    }
}

async function applyChange(root, change) {
    if (change.op === 'move') {
        const from = resolveInside(root, change.from);
        const to = resolveInside(root, change.to);
        if (!fs.existsSync(from)) {
            throw new ConflictError(`${change.from} is missing, so it cannot be moved`);
        }
        if (fs.existsSync(to)) {
            throw new ConflictError(`${change.to} already exists, so ${change.from} cannot be moved there`);
        }
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.rename(from, to);
        return;
    }
    if (change.op !== 'write' && change.op !== 'delete') {
        throw new AppError(`unknown upgrade change "${change.op}"`);
    }
    const file = resolveInside(root, change.path);
    if (await readIfExists(file) !== change.before) {
        throw new ConflictError(`${change.path} is not as the upgrade expected; it may have changed meanwhile`);
    }
    if (change.op === 'delete') {
        await fsp.unlink(file);
        return;
    }
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomSuffix(8)}.tmp`);
    await fsp.writeFile(temp, change.text, { flag: 'wx' });
    await fsp.rename(temp, file);
}

async function newBackupDir(root, backup, format) {
    if (!backup) {
        throw new AppError('choose a folder for the backup, outside the database and any Obsidian vault');
    }
    if (!fs.statSync(path.resolve(backup), { throwIfNoEntry: false })?.isDirectory()) {
        throw new AppError(`the backup folder does not exist: ${path.resolve(backup)}`);
    }
    const parent = await fsp.realpath(backup);
    if (isInside(parent, root)) {
        throw new AppError(`the backup folder cannot be inside the database: ${parent}`);
    }
    const vault = findObsidianVault(parent);
    if (vault) {
        throw new AppError(`the backup folder is inside the Obsidian vault ${vault}, which would see every record twice`);
    }
    const date = new Date().toISOString().slice(0, 10);
    const base = path.join(parent, `${path.basename(root)}.format-${format}-backup-${date}`);
    let dir = base;
    for (let n = 2; fs.existsSync(dir); n++) {
        dir = `${base}-${n}`;
    }
    return dir;
}

function isInside(dir, root) {
    return dir === root || dir.startsWith(root + path.sep);
}

/** The database's real path; throws when anything in it is a symbolic link. */
async function realDatabase(root) {
    const real = await fsp.realpath(path.resolve(root));
    const links = await symbolicLinks(real);
    if (links.length) {
        const shown = links.slice(0, 10).join(', ') + (links.length > 10 ? `, and ${links.length - 10} more` : '');
        throw new AppError(`the database holds symbolic links (${shown}); an upgrade would write through them. Replace them with what they point to, then upgrade`);
    }
    return real;
}

async function symbolicLinks(root, relative = '') {
    const links = [];
    for (const entry of await fsp.readdir(path.join(root, relative), { withFileTypes: true })) {
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) {
            links.push(rel);
        } else if (entry.isDirectory()) {
            links.push(...await symbolicLinks(root, rel));
        }
    }
    return links;
}

async function copyDatabase(from, to) {
    await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
}

/** The notes on the plan's files, as `path: note`: what a reader of the plan should check. */
export function planNotes(plan) {
    return plan.steps.flatMap(step => step.changes.filter(change => change.note).map(change => `${change.path}: ${change.note}`));
}

/** The plan as text, with a diff for each file written. */
export function formatPlan(plan) {
    if (!plan.steps.length) {
        return `The database is format ${plan.from}, which is current: nothing to upgrade.\n`;
    }
    const lines = [`Upgrade from format ${plan.from} to ${plan.to}:`];
    for (const step of plan.steps) {
        lines.push('', `Format ${step.from} → ${step.to}: ${step.summary}`);
        for (const change of step.changes) {
            lines.push(...describeChange(change));
        }
    }
    return lines.join('\n') + '\n';
}

function describeChange(change) {
    if (change.op === 'move') {
        return [`  move    ${change.from} → ${change.to}`];
    }
    if (change.op === 'delete') {
        return [`  delete  ${change.path}`];
    }
    const heading = `  ${change.before === null ? 'create' : 'update'}  ${change.path}`;
    const note = change.note ? [`          note: ${change.note}`] : [];
    const rows = foldUnchanged(diffLines(change.before ?? '', change.text));
    return [heading, ...note, ...rows.map(diffRow)];
}

const DIFF_MARK = { same: ' ', removed: '-', added: '+' };

function diffRow(row) {
    if (row.kind === 'skipped') {
        return `          … ${row.count} unchanged line${row.count === 1 ? '' : 's'}`;
    }
    return `        ${DIFF_MARK[row.kind]} ${row.text}`;
}
