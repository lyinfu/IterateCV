import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyUpgrade, planUpgrade } from '../src/app/lib/upgrade/index.js';
import { formatPatch, unifiedHunks } from '../src/app/lib/upgrade/patch.js';

const OLD = new Date('2020-05-06T07:08:09Z');

const FORMAT_1 = {
    'db.yaml': '# kept\napp: iteratecv\nformat: 1\n',
    'meta/types/job/template.njk': '<p>{{ block.meta.Name }}</p>',
    'meta/types/job/logo.png': '\u0089PNG\r\n',
    'meta/themes/plain/theme.yml': 'name: Plain\nlayout: layout.njk\nstyle: style.css',
    'meta/themes/plain/layout.njk': '',
    'meta/themes/plain/style.css': '',
    'data/blocks/base-1aaaaa.yml.md': '---\ntype: job\nmeta:\n  Name: Acme\n---\nbody\n',
    'data/blocks/核心技能-2bbbbb.yml.md': '---\nuse: "[[base-1aaaaa.yml]]"\n---\n',
    'data/pages/My CV.yml.md': '---\ntype: cv\nsections:\n  - blocks:\n      - use: "[[核心技能-2bbbbb.yml]]"\n---\n',
    'data/blocks/flow-3ccccc.yml.md': '---\nmetadata: {source: LinkedIn}\ntype: job\n---\n',
    'blob/notes.txt': 'untouched\n',
};

async function makeDatabase(dir) {
    for (const [rel, text] of Object.entries(FORMAT_1)) {
        const file = path.join(dir, rel);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, text);
        await fsp.utimes(file, OLD, OLD);
    }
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

test('the patch, applied with git, gives the same database as the upgrade', async t => {
    const parent = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-patch-'));
    t.after(() => fsp.rm(parent, { recursive: true, force: true }));
    const [patched, upgraded, backups] = ['patched', 'upgraded', 'backups'].map(name => path.join(parent, name));
    await makeDatabase(patched);
    await makeDatabase(upgraded);
    await fsp.mkdir(backups);

    const patch = await formatPatch(patched, await planUpgrade(patched, { target: 2 }));
    assert.match(patch, /^diff --git a\/data\/blocks\/base-1aaaaa\.yml\.md b\/data\/blocks\/base-1aaaaa\.icv\.md\nrename from /m);
    assert.match(patch, /^rename from meta\/types\/job\/logo\.png\nrename to definitions\/blocks\/job\/logo\.png\n(?!---)/m, 'a file only moved has no hunks');
    assert.doesNotMatch(patch, /blob\/notes\.txt/, 'untouched files are left out');
    assert.match(patch, /^Upgrade from format 1 to 2\. Check these files:\n {2}data\/blocks\/flow-3ccccc\.icv\.md: written out whole/, 'notes come first');
    await fsp.writeFile(path.join(parent, 'upgrade.patch'), patch);
    execFileSync('git', ['apply', path.join(parent, 'upgrade.patch')], { cwd: patched });

    await applyUpgrade(upgraded, { target: 2, backup: backups });
    assert.deepEqual(await snapshot(patched), await snapshot(upgraded));
});

test('hunks: context, ranges, and a last line without a newline', () => {
    const before = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
    const after = before.replace('line 2', 'line two').replace('line 12', 'line twelve');
    assert.deepEqual(unifiedHunks(before, after), [
        '@@ -1,5 +1,5 @@', ' line 1', '-line 2', '+line two', ' line 3', ' line 4', ' line 5',
        '@@ -9,4 +9,4 @@', ' line 9', ' line 10', ' line 11', '-line 12', '\\ No newline at end of file', '+line twelve', '\\ No newline at end of file',
    ]);
    assert.deepEqual(unifiedHunks('a', 'a\n'), ['@@ -1,1 +1,1 @@', '-a', '\\ No newline at end of file', '+a']);
    assert.deepEqual(unifiedHunks('', 'a\nb\n'), ['@@ -0,0 +1,2 @@', '+a', '+b']);
    assert.deepEqual(unifiedHunks('a\n', ''), ['@@ -1,1 +0,0 @@', '-a']);
    assert.deepEqual(unifiedHunks('same\n', 'same\n'), []);
});

test('a plan that moves a file onto one it deleted cannot be shown as a patch', async t => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'iteratecv-patch-'));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    await fsp.writeFile(path.join(root, 'a.txt'), 'a\n');
    await fsp.writeFile(path.join(root, 'b.txt'), 'b\n');
    const plan = { from: 1, to: 2, steps: [{ changes: [{ op: 'delete', path: 'a.txt', before: 'a\n' }, { op: 'move', from: 'b.txt', to: 'a.txt' }] }] };
    await assert.rejects(formatPatch(root, plan), /moves b\.txt onto a\.txt/);
});
