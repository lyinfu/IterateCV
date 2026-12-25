// Editing a page's YAML source so that a change to some entries leaves every
// other line as written.
import { replaceTopLevelKey } from './port.js';
import { dumpYaml, parseYaml } from './record.js';
import { sameData } from './resolve.js';
import { replaceEntryLines } from './section-lines.js';

/**
 * The page's source with entries replaced, `[{section, entry, value}]`, where
 * `sections` is the page's sections once replaced. Only those entries' lines
 * change when they can all be found and the result reads back as `sections`;
 * otherwise `sections` is rewritten whole.
 */
export function withEntriesReplaced(source, replacements, sections) {
    let spliced = source;
    for (const { section, entry, value } of replacements) {
        spliced = spliced === null ? null : replaceEntryLines(spliced, section, entry, dumpYaml([value]).replace(/\s+$/, '').split('\n'));
    }
    try {
        if (spliced !== null && sameData(parseYaml(spliced).sections, sections)) {
            return spliced;
        }
    } catch {
        // Falls back to rewriting `sections`.
    }
    return replaceTopLevelKey(source, 'sections', sections);
}
