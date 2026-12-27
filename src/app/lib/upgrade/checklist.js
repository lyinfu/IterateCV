// What the user confirms before an upgrade is applied. Keep this list in step
// with the app: an upgrade step can add items of its own with `checks`.
import fs from 'node:fs';
import path from 'node:path';

/** The nearest folder at or above `dir` that Obsidian opens as a vault (it holds `.obsidian/`), or null. */
export function findObsidianVault(dir) {
    for (let at = path.resolve(dir); ; at = path.dirname(at)) {
        if (fs.existsSync(path.join(at, '.obsidian'))) {
            return at;
        }
        if (path.dirname(at) === at) {
            return null;
        }
    }
}

/** The items to confirm, as sentences; `steps` may add their own `checks`. */
export function checklist({ root, backupParent, vault, steps = [] }) {
    const vaultItem = vault
        ? `The Obsidian vault that holds the database (${vault}) is backed up BY YOU: the backup made here covers ONLY the database.`
        : 'If the database is inside an Obsidian vault, that vault is backed up BY YOU: the backup made here covers ONLY the database.';
    return [
        `The backup goes to ${backupParent ?? 'the folder given with --backup'}, which is outside every Obsidian vault and every folder a sync service or another app watches for notes; otherwise every record is seen twice.`,
        vaultItem,
        `Obsidian, and any other app or sync service that edits ${root}, is closed or paused until the upgrade is done.`,
        ...steps.flatMap(step => step.checks ?? []),
    ];
}

/** Asks about each item in turn; true only when every answer is yes. `ask` returns the user's answer. */
export async function confirmEach(items, ask) {
    for (const [i, item] of items.entries()) {
        const answer = await ask(`${i + 1}/${items.length}. ${item}\n   Confirmed? [y/N] `);
        if (!/^\s*y(es)?\s*$/i.test(answer)) {
            return false;
        }
    }
    return true;
}
