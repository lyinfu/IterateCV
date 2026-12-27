// Checks the whole database: unreadable files, unknown types and themes,
// broken `use` links and cycles, schema violations, and stale, unused or
// hidden page references.
import { BLOCKS, PAGES, Resolver, isHiddenType } from './resolve.js';
import { parseLink } from './links.js';
import { renderPage } from './render.js';

export function checkDatabase({ store, registry, config }) {
    const issues = [];
    const add = (level, collection, id, message) => issues.push({ level, collection, id, message });

    for (const message of registry.errors) {
        add('error', 'definitions', null, message);
    }

    const resolver = new Resolver(store);
    for (const record of store.list(BLOCKS)) {
        if (record.error) {
            add('error', BLOCKS, record.id, record.error);
            continue;
        }
        try {
            const block = resolver.block(record.id);
            if (!block.type) {
                add('error', BLOCKS, record.id, 'no "type", and no base that has one');
            } else if (!registry.types.has(block.type)) {
                add('error', BLOCKS, record.id, `unknown type "${block.type}"`);
            } else {
                for (const problem of registry.validate(block)) {
                    add('warning', BLOCKS, record.id, problem);
                }
            }
        } catch (e) {
            add('error', BLOCKS, record.id, e.message);
        }
    }

    for (const record of store.list(PAGES)) {
        if (record.error) {
            add('error', PAGES, record.id, record.error);
            continue;
        }
        try {
            const { warnings } = renderPage({ store, registry, config }, record.id);
            for (const w of warnings.filter(w => !w.startsWith('definitions: '))) {
                add('warning', PAGES, record.id, w);
            }
        } catch (e) {
            add('error', PAGES, record.id, e.message);
        }
        const used = Resolver.usedIds(record.data);
        const references = record.data.references;
        if (references && typeof references === 'object') {
            for (const key of Object.keys(references)) {
                const id = parseLink(key) ?? key;
                if (!used.includes(id)) {
                    add('warning', PAGES, record.id, `the reference copy of "${id}" is not used by any section`);
                } else if (isHiddenType(record.data.settings, references[key]?.type)) {
                    add('warning', PAGES, record.id, `the reference copy of "${id}" is of a hidden type; refresh references to remove it`);
                }
            }
        }
        // Out-of-date and missing copies are reported by the render above.
    }
    return issues;
}
