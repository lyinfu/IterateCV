#!/usr/bin/env node
// iteratecv serve | init | doctor | render <page> [-o file.html] | port <page> [-o file.icv.md] | migrate <vault> --to <dir>
//           | upgrade --dry-run [--as-patch <file>] | upgrade --apply --backup <folder>
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from './lib/config.js';
import { Store } from './lib/store.js';
import { loadRegistry } from './lib/registry.js';
import { renderPage } from './lib/render.js';
import { withReferences } from './lib/port.js';
import { checkDatabase } from './lib/doctor.js';
import { dumpYaml, joinRecordText } from './lib/record.js';
import { startServer } from './lib/server.js';
import { createDatabase, openOrCreateDatabase } from './lib/init.js';
import { migrate, formatReport } from './lib/migrate/index.js';
import readline from 'node:readline/promises';
import { applyUpgrade, formatPlan, planNotes, planUpgrade, upgradeChecklist } from './lib/upgrade/index.js';
import { confirmEach } from './lib/upgrade/checklist.js';
import { formatPatch } from './lib/upgrade/patch.js';
import { parseYaml } from './lib/record.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..'); // the repository root, which holds config.yaml
const DEFAULT_CONFIG = path.join(ROOT, 'config.yaml');

const USAGE = `usage: node src/app/cli.js <command> [options]

  serve                      start the app (default); in an empty data folder, it makes a new database first
  init                       make a new database in the data folder, which must exist and be empty
  doctor                     check the database for problems
  render <page> [-o file]    write a page as HTML (stdout without -o)
  port <page> [-o file]      write a portable copy of a page, carrying every block it uses
  migrate <vault> --to <dir> migrate a v1 (Obsidian) vault into a v2 database; the vault is only read
      --blocks <folder>      v1 block notes, in the vault (default: "600 Elements")
      --pages <folder>       v1 CVs and layouts, in the vault (default: "700 Applications")
      --types <file.yml>     v2 type and language for v1 type codes of your own: {PRJEN: {type: project, lang: en}}
      --all                  also migrate the notes that would be left out with a warning (no type code, unreadable
                             YAML, no sections, a duplicate name), so they can be fixed or deleted afterwards
      --strip-codes          drop the type code from titles: "EMPEN1 Speedwagon 1" is titled "Speedwagon 1"
      --keep-names           ids are the note names as they are: "EMPEN1 Speedwagon 1.icv.md", linked as
                             [[EMPEN1 Speedwagon 1.icv]] (instead of slugs: empen1-speedwagon-1)
      --dry-run              print the report without writing anything
  upgrade --dry-run          show what upgrading the database to this app's format would change
      --as-patch <file>      write it to <file> instead, as a patch in git's format (git apply can apply it)
  upgrade --apply            after you confirm a checklist, back the database up, then upgrade it
      --backup <folder>      required with --apply: an existing folder, outside the database and any Obsidian
                             vault, that gets a dated copy of the database

options:
  -c, --config <file>        config file (default: config.yaml at the repository root;
                             copy config.example.yaml to make one, or pass it to run the demo)`;

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            config: { type: 'string', short: 'c', default: DEFAULT_CONFIG },
            out: { type: 'string', short: 'o' },
            to: { type: 'string' },
            blocks: { type: 'string' },
            pages: { type: 'string' },
            types: { type: 'string' },
            'dry-run': { type: 'boolean' },
            all: { type: 'boolean' },
            'strip-codes': { type: 'boolean' },
            'keep-names': { type: 'boolean' },
            apply: { type: 'boolean' },
            backup: { type: 'string' },
            'as-patch': { type: 'string' },
            help: { type: 'boolean', short: 'h' },
        },
    });
    const [command = 'serve', target] = positionals;
    if (values.help) {
        console.log(USAGE);
        return 0;
    }
    const config = await loadConfig(values.config).catch(e => {
        if (e.code === 'ENOENT' && path.resolve(values.config) === DEFAULT_CONFIG) {
            throw new Error('no config.yaml. Copy config.example.yaml to config.yaml and set general.dataDir to your '
                + 'own data, or run the demo with `npm run demo` (or --config config.example.yaml).');
        }
        throw e;
    });

    if (command === 'migrate') {
        if (!target || (!values.to && !values['dry-run'])) {
            console.error('usage: node src/app/cli.js migrate <vault> --to <dir> [--all] [--strip-codes] [--keep-names] [--dry-run]');
            return 2;
        }
        const options = {
            blocksDir: values.blocks,
            pagesDir: values.pages,
            types: values.types ? parseYaml(await fsp.readFile(values.types, 'utf8')) : {},
            dryRun: values['dry-run'],
            all: values.all ?? false,
            stripCodes: values['strip-codes'] ?? false,
            keepNames: values['keep-names'] ?? false,
            config,
        };
        for (const k of ['blocksDir', 'pagesDir']) {
            if (options[k] === undefined) {
                delete options[k];
            }
        }
        const result = await migrate(target, values.to, options);
        if (!result.written) {
            process.stdout.write(formatReport(result.plan.report));
            return 0;
        }
        const errors = result.issues.filter(i => i.level === 'error').length;
        console.log(`${result.plan.blocks.length} blocks and ${result.plan.pages.length} pages written to ${values.to}`);
        console.log(`${result.plan.report.warnings.length} warnings, doctor: ${errors} errors. Report: ${result.reportPath}`);
        return errors ? 1 : 0;
    }

    if (command === 'upgrade') {
        return upgrade(config.general.dataDir, { dryRun: values['dry-run'], apply: values.apply, backup: values.backup, asPatch: values['as-patch'], defaultTheme: config.general.defaultTheme });
    }

    if (command === 'init') {
        await createDatabase(config.general.dataDir);
        console.log(`Created a new database in ${config.general.dataDir}`);
        return 0;
    }

    if (command === 'serve') {
        if ((await openOrCreateDatabase(config.general.dataDir)).created) {
            console.log(`Created a new database in ${config.general.dataDir}`);
        }
        await startServer(config);
        console.log(`IterateCV: http://localhost:${config.general.port}/  (data: ${config.general.dataDir})`);
        return null;
    }

    const store = await new Store(config.general.dataDir).load();
    const registry = await loadRegistry(config.general.dataDir);
    const ctx = { store, registry, config };
    const output = async text => {
        if (values.out) {
            await fsp.writeFile(values.out, text);
        } else {
            process.stdout.write(text);
        }
    };

    if (command === 'doctor') {
        const issues = checkDatabase(ctx);
        for (const i of issues) {
            console.log(`${i.level.padEnd(7)} ${i.collection}${i.id ? `/${i.id}` : ''}: ${i.message}`);
        }
        console.log(issues.length ? `${issues.length} issue(s)` : 'no issues');
        return issues.some(i => i.level === 'error') ? 1 : 0;
    }

    if (!target) {
        console.error(USAGE);
        return 2;
    }

    if (command === 'render') {
        const { html, warnings } = renderPage(ctx, target);
        warnings.forEach(w => console.error(`warning: ${w}`));
        await output(html);
        return 0;
    }

    if (command === 'port') {
        const { data, warnings } = withReferences(store, store.require('pages', target).data);
        warnings.forEach(w => console.error(`warning: ${w}`));
        await output(joinRecordText(dumpYaml(data)));
        return 0;
    }

    console.error(USAGE);
    return 2;
}

async function upgrade(root, { dryRun, apply, backup, asPatch, defaultTheme }) {
    if (dryRun === apply || (asPatch && !dryRun)) {
        console.error('usage: node src/app/cli.js upgrade --dry-run [--as-patch <file>] | upgrade --apply --backup <folder>');
        return 2;
    }
    const plan = await planUpgrade(root, { defaultTheme });
    if (asPatch && plan.steps.length) {
        await fsp.writeFile(asPatch, await formatPatch(root, plan));
        console.log(`Upgrade from format ${plan.from} to ${plan.to}: the changes are in ${path.resolve(asPatch)}`);
        for (const note of planNotes(plan)) {
            console.log(`  check ${note}`);
        }
    } else {
        process.stdout.write(formatPlan(plan));
    }
    if (!plan.steps.length) {
        return 0;
    }
    const items = await upgradeChecklist(root, { backup });
    if (dryRun) {
        console.log(`\nTo apply it, run with --apply --backup <folder>. You will be asked to confirm:`);
        items.forEach((item, i) => console.log(`  ${i + 1}. ${item}`));
        return 0;
    }
    if (!backup) {
        console.error('--apply needs --backup <folder>: an existing folder outside the database and any Obsidian vault');
        return 2;
    }
    if (!process.stdin.isTTY) {
        console.error('upgrade --apply asks for confirmation, so it has to run in a terminal');
        return 2;
    }
    console.log('\nBefore upgrading, confirm each of these:');
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    const confirmed = await confirmEach(items, question => prompt.question(question)).finally(() => prompt.close());
    if (!confirmed) {
        console.log('Not confirmed: nothing was changed.');
        return 1;
    }
    const result = await applyUpgrade(root, { backup, defaultTheme });
    console.log(`Backed up to ${result.backup}`);
    console.log(`Upgraded from format ${result.from} to ${result.to}`);
    return 0;
}

main().then(code => {
    if (code !== null) {
        process.exitCode = code;
    }
}, e => {
    console.error(`error: ${e.message}`);
    process.exitCode = 1;
});
