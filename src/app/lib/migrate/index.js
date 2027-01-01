// Migrates a v1 vault into a v2 database. The vault is only read. The
// database is created if needed (with the app's block types and themes);
// nothing in it is overwritten: if any id is taken, nothing is written.
//
// Part of the v1 migrator; remove with it once v1 is no longer supported.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../store.js';
import { DEFINITIONS_DIR, loadRegistry } from '../registry.js';
import { checkDatabase } from '../doctor.js';
import { withReferences } from '../port.js';
import { planMigration } from './plan.js';
import { upgradePageData } from '../upgrade/format-3.js';

// The example database in the repository, whose definitions a new database starts from.
const APP_DB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'example', 'db');

/** Creates a database at `dir` with the app's definitions (block types, themes, locale), unless one is there. */
export async function initDatabase(dir) {
    if (fs.existsSync(path.join(dir, 'db.yaml'))) {
        return false;
    }
    await fsp.mkdir(dir, { recursive: true });
    await fsp.copyFile(path.join(APP_DB, 'db.yaml'), path.join(dir, 'db.yaml'));
    await fsp.cp(path.join(APP_DB, DEFINITIONS_DIR), path.join(dir, DEFINITIONS_DIR), { recursive: true, errorOnExist: true, force: false });
    await fsp.mkdir(path.join(dir, 'blob'), { recursive: true });
    return true;
}

export async function migrate(vault, target, options = {}) {
    const plan = await planMigration(vault, options);
    if (options.dryRun) {
        return { plan, written: false };
    }
    const created = await initDatabase(path.resolve(target));
    const store = await new Store(target).load();

    const clashes = [
        ...plan.blocks.filter(b => store.get('blocks', b.id)).map(b => `blocks/${b.id}`),
        ...plan.pages.filter(p => store.get('pages', p.id)).map(p => `pages/${p.id}`),
        ...plan.assets.filter(a => fs.existsSync(path.join(store.root, 'blob', a.name))).map(a => `blob/${a.name}`),
    ];
    if (clashes.length) {
        throw new Error(`these already exist in ${store.root}, so nothing was written: ${clashes.join(', ')}`);
    }

    for (const a of plan.assets) {
        await fsp.copyFile(a.from, path.join(store.root, 'blob', a.name), fs.constants.COPYFILE_EXCL);
    }
    for (const b of plan.blocks) {
        await store.create('blocks', { data: b.data }, { id: b.id });
    }
    for (const p of plan.pages) {
        // The plan is in the shape of format 2, which v1 maps to most directly.
        let data = upgradePageData(p.data, p.id);
        if (data.references !== undefined) {
            // Fresh copies from the migrated blocks; the v1 copies stay only for blocks that are missing.
            const rebuilt = withReferences(store, data);
            data = rebuilt.data;
            plan.report.warnings.push(...rebuilt.warnings.map(message => ({ file: p.source, message })));
        }
        await store.create('pages', { data }, { id: p.id });
    }

    const registry = await loadRegistry(store.root);
    const issues = checkDatabase({ store, registry, config: options.config ?? {} });
    const reportText = formatReport(plan.report, issues, { vault: path.resolve(vault), target: store.root, created });
    await fsp.writeFile(path.join(store.root, 'migration-report.md'), reportText);
    return { plan, issues, written: true, reportPath: path.join(store.root, 'migration-report.md'), reportText };
}

const OPTION_FLAGS = { all: '--all', stripCodes: '--strip-codes', keepNames: '--keep-names' };

export function formatReport(report, issues = null, { vault = '', target = '', created = false } = {}) {
    const lines = ['# IterateCV migration report', ''];
    if (vault) {
        lines.push(`From \`${vault}\` to \`${target}\`${created ? ' (a new database)' : ''}.`, '');
    }
    const used = Object.entries(OPTION_FLAGS).filter(([k]) => report.options?.[k]).map(([, flag]) => `\`${flag}\``);
    if (used.length) {
        lines.push(`Options: ${used.join(', ')}.`, '');
    }
    lines.push(`- ${report.blocks.length} blocks, ${report.variants.length} of them variants of another block`);
    lines.push(`- ${report.pages.length} pages`);
    lines.push(`- ${report.assets.length} attachments copied to blob/`);
    const byAll = report.skipped.filter(s => s.all).length;
    lines.push(`- ${report.skipped.length} notes not migrated${byAll ? ` (${byAll} of them would be with --all)` : ''}`);
    lines.push(`- ${report.warnings.length} warnings`);
    if (issues) {
        lines.push(`- doctor: ${issues.filter(i => i.level === 'error').length} errors, ${issues.filter(i => i.level === 'warning').length} warnings`);
    }
    if (report.unknownTypes.length) {
        lines.push('', '## Types without a v2 equivalent', '',
            `These v1 type codes were kept as the type name: ${report.unknownTypes.map(t => `\`${t}\``).join(', ')}.`,
            'Add `definitions/blocks/<type>/` for each, or map them with `--types` and migrate again.');
    }
    if (issues?.length) {
        lines.push('', '## Doctor', '');
        for (const i of issues) {
            lines.push(`- ${i.level}: ${i.collection}${i.id ? `/${i.id}` : ''}: ${i.message}`);
        }
    }
    lines.push('', '## Pages', '');
    for (const p of report.pages) {
        lines.push(`- ${p.name} → \`${p.id}\` (${p.format}, ${p.lang ? `lang ${p.lang}` : 'no lang: uses defaultLang'})`);
    }
    lines.push('', '## Blocks', '');
    for (const b of report.blocks) {
        lines.push(`- ${b.name} → \`${b.id}\` (${b.type}${b.base ? `, a variant of ${b.base}` : ''})`);
    }
    if (report.skipped.length) {
        lines.push('', '## Not migrated', '');
        for (const s of report.skipped) {
            lines.push(`- ${s.file}: ${s.reason}${s.all ? ' (--all migrates it)' : ''}`);
        }
    }
    if (report.warnings.length) {
        lines.push('', '## Warnings', '');
        for (const w of report.warnings) {
            lines.push(`- ${w.file}: ${w.message}`);
        }
    }
    return `${lines.join('\n')}\n`;
}
