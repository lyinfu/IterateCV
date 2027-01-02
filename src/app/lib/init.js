// A new database is a `db.yaml` at the app's format, written only into a
// folder that exists and is empty: a missing folder may be a typo in
// `general.dataDir`, and a folder with files in it is someone's. The
// collections are made when the database is opened; block types, page types
// and themes are the app's own until the database adds its own.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './errors.js';
import { DB_FORMAT } from './store.js';

// What the system leaves in a folder, which does not make it someone's.
const SYSTEM_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

const DB_YAML = `# IterateCV database. \`format\` is the layout version of this directory; the
# app refuses to open a newer one, and \`upgrade\` takes an older one to it.
app: iteratecv
format: ${DB_FORMAT}
`;

/** What is at `root`: a database, an empty folder, nothing, a file, or a folder of other files ("files", with `vault` when it is an Obsidian vault). */
export async function databaseState(root) {
    let names;
    try {
        names = await fsp.readdir(root);
    } catch (e) {
        if (e.code === 'ENOENT') {
            return { kind: 'missing' };
        }
        if (e.code === 'ENOTDIR') {
            return { kind: 'file' };
        }
        throw e;
    }
    if (names.includes('db.yaml')) {
        return { kind: 'database' };
    }
    const own = names.filter(name => !SYSTEM_FILES.has(name));
    return own.length ? { kind: 'files', vault: own.includes('.obsidian') } : { kind: 'empty' };
}

/** Why `root` cannot be opened or made a database, for a state that is neither. */
function notADatabase(root, state) {
    if (state.kind === 'missing') {
        return `${root} does not exist: for a new database, create it as an empty folder; otherwise check general.dataDir in config.yaml`;
    }
    if (state.kind === 'file') {
        return `${root} is a file, not a folder: point general.dataDir in config.yaml at a database folder, or at an empty one for a new database`;
    }
    const vault = state.vault ? '; it looks like an Obsidian vault: for a v1 vault, run `migrate <vault> --to <folder>`' : '';
    return `${root} has files but no db.yaml, so it is not a database, and a new one is only made in an empty folder${vault}`;
}

/** Writes a new database into `root`, an empty folder; throws for anything else. */
export async function createDatabase(root) {
    root = path.resolve(root);
    const state = await databaseState(root);
    if (state.kind === 'database') {
        throw new AppError(`${root} is a database already`);
    }
    if (state.kind !== 'empty') {
        throw new AppError(notADatabase(root, state));
    }
    await fsp.writeFile(path.join(root, 'db.yaml'), DB_YAML, { flag: 'wx' });
}

/** The database at `root`, made first when `root` is an empty folder: whether it was. Throws when `root` is neither. */
export async function openOrCreateDatabase(root) {
    root = path.resolve(root);
    const state = await databaseState(root);
    if (state.kind === 'database') {
        return { created: false };
    }
    if (state.kind === 'empty') {
        await createDatabase(root);
        return { created: true };
    }
    throw new AppError(notADatabase(root, state));
}
