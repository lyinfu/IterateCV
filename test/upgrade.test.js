import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyUpgrade, formatPlan, planUpgrade, stepsBetween, upgradeChecklist } from '../src/app/lib/upgrade/index.js';
import { confirmEach } from '../src/app/lib/upgrade/checklist.js';

const DB_YAML = '# A comment that must survive.\napp: iteratecv\nformat: 1\n';
const BLOCK = '---\ntype: skill\nmeta:\n  Name: Hamon\n---\nbody\n';

// Step 2 reads a file that only step 1 creates, so chaining is tested too.
const UPGRADES = [
    {
        from: 1,
        to: 2,
        summary: 'rename records and meta',
        async plan(root) {
            const before = await fsp.readFile(path.join(root, 'data/blocks/a.yml.md'), 'utf8');
            return [
                { op: 'move', from: 'data/blocks/a.yml.md', to: 'data/blocks/a.icv.md' },
                { op: 'write', path: 'data/blocks/a.icv.md', before, text: before.replace('meta:', 'fields:') },
            ];
        },
    },
    {
        from: 2,
        to: 3,
        summary: 'add a note',
        async plan(root) {
            const block = await fsp.readFile(path.join(root, 'data/blocks/a.icv.md'), 'utf8');
            return [{ op: 'write', path: 'notes.txt', before: null, text: `${block.split('\n').length} lines\n` }];
        },
    },
];

async function makeDatabase(t, dbYaml = DB_YAML) {
    // Real paths, as the runner reports them; the system's temporary folder can be a link.
    const parent = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-upgrade-test-')));
    t.after(() => fsp.rm(parent, { recursive: true, force: true }));
    const root = path.join(parent, 'db');
    await fsp.mkdir(path.join(root, 'data/blocks'), { recursive: true });
    await fsp.writeFile(path.join(root, 'db.yaml'), dbYaml);
    await fsp.writeFile(path.join(root, 'data/blocks/a.yml.md'), BLOCK);
    const backup = path.join(parent, 'backups');
    await fsp.mkdir(backup);
    return { parent, root, backup };
}

async function snapshot(dir) {
    const files = {};
    for (const entry of await fsp.readdir(dir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
            const full = path.join(entry.parentPath, entry.name);
            files[path.relative(dir, full)] = await fsp.readFile(full, 'utf8');
        }
    }
    return files;
}

test('planning runs every step in order and leaves the database alone', async t => {
    const { root } = await makeDatabase(t);
    const before = await snapshot(root);
    const plan = await planUpgrade(root, { upgrades: UPGRADES, target: 3 });

    assert.deepEqual(await snapshot(root), before);
    assert.deepEqual(plan.steps.map(s => [s.from, s.to]), [[1, 2], [2, 3]]);
    assert.deepEqual(plan.steps[1].changes[0], { op: 'write', path: 'notes.txt', before: null, text: '7 lines\n' });

    const text = formatPlan(plan);
    assert.match(text, /move {4}data\/blocks\/a\.yml\.md → data\/blocks\/a\.icv\.md/);
    assert.match(text, /- meta:\n.*\+ fields:/);
    assert.match(text, /create {2}notes\.txt/);
    assert.match(text, /\+ format: 3/);
});

test('applying backs up first, then upgrades in place and bumps the format', async t => {
    const { root, backup } = await makeDatabase(t);
    const original = await snapshot(root);
    const result = await applyUpgrade(root, { upgrades: UPGRADES, target: 3, backup });

    assert.equal(path.dirname(result.backup), backup);
    assert.match(path.basename(result.backup), /^db\.format-1-backup-\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(await snapshot(result.backup), original);
    assert.deepEqual(await snapshot(root), {
        'db.yaml': DB_YAML.replace('format: 1', 'format: 3'),
        'data/blocks/a.icv.md': BLOCK.replace('meta:', 'fields:'),
        'notes.txt': '7 lines\n',
    });
});

test('a second backup on the same day gets its own folder', async t => {
    const { root, backup } = await makeDatabase(t);
    const bumpOnly = [{ from: 1, to: 2, summary: 'bump', plan: async () => [] }];
    const first = await applyUpgrade(root, { upgrades: bumpOnly, target: 2, backup });
    await fsp.writeFile(path.join(root, 'db.yaml'), DB_YAML);
    const second = await applyUpgrade(root, { upgrades: bumpOnly, target: 2, backup });
    assert.equal(second.backup, `${first.backup}-2`);
});

test('a current database needs no steps and gets no backup', async t => {
    const { root, backup } = await makeDatabase(t);
    const result = await applyUpgrade(root, { upgrades: UPGRADES, target: 1, backup });
    assert.deepEqual(result.steps, []);
    assert.equal(result.backup, null);
    assert.deepEqual(await fsp.readdir(backup), []);
    assert.match(formatPlan(await planUpgrade(root, { upgrades: UPGRADES, target: 1 })), /nothing to upgrade/);
});

test('a missing step or a newer database is refused', () => {
    assert.throws(() => stepsBetween(1, 4, UPGRADES), /no upgrade from format 3 to 4/);
    assert.throws(() => stepsBetween(3, 2, UPGRADES), /newer than this app supports/);
});

test('a file that is not as planned stops the upgrade and names the backup', async t => {
    const { root, backup } = await makeDatabase(t);
    const stale = [{
        from: 1,
        to: 2,
        summary: 'stale',
        plan: async () => [{ op: 'write', path: 'data/blocks/a.yml.md', before: 'something else', text: 'x' }],
    }];
    await assert.rejects(applyUpgrade(root, { upgrades: stale, target: 2, backup }), e => {
        assert.match(e.message, /a\.yml\.md is not as the upgrade expected/);
        assert.match(e.message, /the backup is in .*db\.format-1-backup-/);
        return true;
    });
    assert.equal(await fsp.readFile(path.join(root, 'data/blocks/a.yml.md'), 'utf8'), BLOCK);
});

test('changes outside the database are refused', async t => {
    const { parent, root } = await makeDatabase(t);
    const escaping = [{
        from: 1,
        to: 2,
        summary: 'escape',
        plan: async () => [{ op: 'write', path: '../outside.txt', before: null, text: 'x' }],
    }];
    await assert.rejects(planUpgrade(root, { upgrades: escaping, target: 2 }), /outside the database/);
    assert.ok(!fs.existsSync(path.join(parent, 'outside.txt')));
});

test('the backup folder must be given, exist, and be outside the database and any vault', async t => {
    const { parent, root } = await makeDatabase(t);
    const vault = path.join(parent, 'vault');
    await fsp.mkdir(path.join(vault, '.obsidian'), { recursive: true });
    await fsp.mkdir(path.join(root, 'inside'));
    const tryBackup = backup => applyUpgrade(root, { upgrades: UPGRADES, target: 2, backup });

    await assert.rejects(tryBackup(undefined), /choose a folder for the backup/);
    await assert.rejects(tryBackup(path.join(parent, 'missing')), /does not exist/);
    await assert.rejects(tryBackup(path.join(root, 'inside')), /cannot be inside the database/);
    await assert.rejects(tryBackup(vault), /inside the Obsidian vault .*vault, which would see every record twice/);
    assert.equal(await fsp.readFile(path.join(root, 'db.yaml'), 'utf8'), DB_YAML);
});

test('the checklist names the vault that holds the database, the backup folder, and what steps add', async t => {
    const { parent, root, backup } = await makeDatabase(t);
    const withCheck = [{ ...UPGRADES[0], checks: ['Plugins that rename files are off.'] }];

    const outside = await upgradeChecklist(root, { upgrades: withCheck, target: 2, backup });
    assert.match(outside[0], new RegExp(`backup goes to ${backup}`));
    assert.match(outside[1], /^If the database is inside an Obsidian vault/);
    assert.equal(outside.at(-1), 'Plugins that rename files are off.');

    await fsp.mkdir(path.join(parent, '.obsidian'));
    const inVault = await upgradeChecklist(root, { upgrades: withCheck, target: 2, backup });
    assert.match(inVault[1], new RegExp(`vault that holds the database \\(${parent}\\) is backed up`));
});

test('confirming stops at the first answer that is not yes', async () => {
    const asked = [];
    const answers = ['y', 'YES', 'n', 'y'];
    const ask = async question => {
        asked.push(question);
        return answers[asked.length - 1];
    };
    assert.equal(await confirmEach(['a', 'b', 'c', 'd'], ask), false);
    assert.equal(asked.length, 3);
    assert.match(asked[0], /^1\/4\. a\n {3}Confirmed\? \[y\/N\] $/);
    assert.equal(await confirmEach(['a', 'b'], async () => ' yes '), true);
});

test('a db.yaml without a format line cannot be bumped', async t => {
    const { root } = await makeDatabase(t, 'app: iteratecv\nformat: "1"\n');
    await assert.rejects(planUpgrade(root, { upgrades: UPGRADES, target: 2 }), /no "format: <number>" line/);
});

test('a comment after the format number is kept', async t => {
    const { root, backup } = await makeDatabase(t, 'app: iteratecv\nformat: 1 # the database format\n');
    await applyUpgrade(root, { upgrades: UPGRADES, target: 3, backup });
    assert.equal(await fsp.readFile(path.join(root, 'db.yaml'), 'utf8'), 'app: iteratecv\nformat: 3 # the database format\n');
});

test('a database reached through a symbolic link is upgraded where it really is, and backed up as files', async t => {
    const { parent, root, backup } = await makeDatabase(t);
    const link = path.join(parent, 'link');
    await fsp.symlink(root, link);
    const original = await snapshot(root);

    await planUpgrade(link, { upgrades: UPGRADES, target: 3 });
    assert.deepEqual(await snapshot(root), original, 'a dry run leaves it alone');

    const result = await applyUpgrade(link, { upgrades: UPGRADES, target: 3, backup });
    assert.ok(!(await fsp.lstat(result.backup)).isSymbolicLink());
    assert.deepEqual(await snapshot(result.backup), original);
    assert.match(await fsp.readFile(path.join(root, 'db.yaml'), 'utf8'), /format: 3/);
});

test('a database holding symbolic links is refused, and left alone', async t => {
    const { parent, root, backup } = await makeDatabase(t);
    const elsewhere = path.join(parent, 'elsewhere');
    await fsp.rename(path.join(root, 'data'), elsewhere);
    await fsp.symlink(elsewhere, path.join(root, 'data'));
    const original = await snapshot(elsewhere);

    await assert.rejects(planUpgrade(root, { upgrades: UPGRADES, target: 3 }), /holds symbolic links \(data\)/);
    await assert.rejects(applyUpgrade(root, { upgrades: UPGRADES, target: 3, backup }), /holds symbolic links/);
    assert.deepEqual(await snapshot(elsewhere), original);
    assert.deepEqual(await fsp.readdir(backup), []);
});
