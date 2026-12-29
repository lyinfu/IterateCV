// A record is one `<id>.icv.md` file: YAML frontmatter holding the data,
// followed by a Markdown body that the app keeps but does not interpret.
import * as yaml from 'js-yaml';
import { spliceTopLevelKey } from './top-level-key.js';

export const EXT = '.icv.md';
export const DEFAULT_BODY = '%% Managed by IterateCV: edit the properties above. %%\n';

// CORE_SCHEMA keeps dates as strings ("1938-03-01"), so JSON Schema can check
// them and writing a record back does not turn them into timestamps.
const YAML_OPTIONS = { schema: yaml.CORE_SCHEMA };

export function isRecordFile(name) {
    return name.endsWith(EXT) && !name.startsWith('.');
}

export function idFromFile(name) {
    return name.slice(0, -EXT.length);
}

export function fileFromId(id) {
    return id + EXT;
}

/** Parses YAML source into a record's data object. Throws on invalid YAML or a non-mapping. */
export function parseYaml(source) {
    const data = yaml.load(source, YAML_OPTIONS);
    if (data === undefined || data === null) {
        return {};
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('the frontmatter must be a mapping of keys to values');
    }
    return data;
}

export function dumpYaml(data) {
    return yaml.dump(data, { ...YAML_OPTIONS, lineWidth: -1, noRefs: true, quotingType: '"' });
}

/** A time in UTC, to the millisecond, the same wherever it is written: `2026-12-24T16:41:39.295Z`. */
export function timestamp(date = new Date()) {
    return date.toISOString();
}

/**
 * YAML source with `metadata` set to a new record's: only `created`, at the
 * end. Everything else stays as written. The time is quoted, so YAML readers
 * that parse timestamps (Obsidian's, YAML 1.1) still see text.
 */
export function withNewMetadata(source, created = timestamp()) {
    const withoutMetadata = spliceTopLevelKey(source, 'metadata', []);
    return spliceTopLevelKey(withoutMetadata, 'metadata', ['metadata:', `  created: ${JSON.stringify(created)}`]);
}

/**
 * YAML source with `metadata.archived` set to `archived`, a UTC time, or
 * removed for null. The other metadata keys are kept, and everything outside
 * `metadata` stays as written; times are quoted, as in withNewMetadata.
 */
export function withArchived(source, data, archived) {
    const current = data?.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? data.metadata : {};
    const { archived: _previous, ...kept } = current;
    const metadata = archived ? { ...kept, archived } : kept;
    const lines = Object.entries(metadata).flatMap(([key, value]) => (typeof value === 'string'
        ? [`  ${key}: ${JSON.stringify(value)}`]
        : dumpYaml({ [key]: value }).replace(/\n$/, '').split('\n').map(line => `  ${line}`)));
    return spliceTopLevelKey(source, 'metadata', lines.length ? ['metadata:', ...lines] : []);
}

/** When the record was archived, or null for an active one. */
export function archivedAt(data) {
    const archived = data?.metadata?.archived;
    return typeof archived === 'string' && archived ? archived : null;
}

/** The record's name as people see it: its title, a FormalName, or its id. */
export function nameOf(record) {
    const data = record.data ?? {};
    return String(data.title ?? data.fields?.FormalName ?? record.id);
}

/** Splits a file into its frontmatter source and body. A file without frontmatter has empty data. */
export function splitFrontmatter(text) {
    if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
    }
    const lines = text.split(/\r?\n/);
    if (!/^---[ \t]*$/.test(lines[0] ?? '')) {
        return { yaml: '', body: text };
    }
    const end = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
    if (end < 0) {
        throw new Error('the frontmatter has no closing "---" line');
    }
    return {
        yaml: lines.slice(1, end).join('\n'),
        body: lines.slice(end + 1).join('\n'),
    };
}

export function parseRecordText(text) {
    const { yaml: source, body } = splitFrontmatter(text);
    return { yaml: source, body, data: parseYaml(source) };
}

/** Builds file text from frontmatter source and a body. */
export function joinRecordText(source, body = DEFAULT_BODY) {
    const fm = source.replace(/\s+$/, '');
    return `---\n${fm ? fm + '\n' : ''}---\n${body}`;
}
