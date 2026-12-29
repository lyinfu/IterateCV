// Archived records stay linked: pages and variants that use one still render
// it. These notes tell an active record that something it renders from is archived.
import { parseLink } from './links.js';
import { archivedAt, nameOf } from './record.js';
import { BLOCKS, PAGES, Resolver } from './resolve.js';

/** The blocks of `id`'s `use` chain, `id` first; stops at a missing block or a cycle. */
function chainOf(resolver, id) {
    const chain = [];
    for (let at = id; at && !chain.some(b => b.id === at);) {
        const block = resolver.record(BLOCKS, at);
        if (!block || block.error) {
            break;
        }
        chain.push(block);
        at = parseLink(block.data?.use);
    }
    return chain;
}

function quoted(block) {
    return `"${nameOf(block)}" (${block.id})`;
}

/** Notes on the archived blocks an active page or block renders from; none for an archived record. */
export function archivedLinkNotes(store, collection, id, overlay = null) {
    const resolver = new Resolver(store, overlay);
    const record = resolver.record(collection, id);
    if (!record || record.error || archivedAt(record.data)) {
        return [];
    }
    if (collection === PAGES) {
        return Resolver.usedIds(record.data).flatMap(usedId => {
            const [used, ...bases] = chainOf(resolver, usedId);
            if (!used) {
                return [];
            }
            if (archivedAt(used.data)) {
                return [`This page uses the archived block ${quoted(used)}.`];
            }
            const base = bases.find(b => archivedAt(b.data));
            return base ? [`This page uses ${quoted(used)}, which inherits from the archived block ${quoted(base)}.`] : [];
        });
    }
    const [, ...bases] = chainOf(resolver, id);
    return bases.filter(b => archivedAt(b.data)).map(b => `This block inherits from the archived block ${quoted(b)}.`);
}
