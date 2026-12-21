// Records reference each other with Obsidian wikilinks. Obsidian strips only
// `.md` from note names, so the note for `foo.yml.md` is `foo.yml` and the
// link Obsidian resolves is `[[foo.yml]]`. `[[foo]]` and `[[foo.yml.md]]` are
// accepted too; folders and `#heading` / `|alias` parts are ignored.

const LINK = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/;

/** The record id a wikilink points to, or null when the value is not a wikilink. */
export function parseLink(value) {
    if (typeof value !== 'string') {
        return null;
    }
    const m = LINK.exec(value);
    if (!m) {
        return null;
    }
    const name = m[1].trim().split('/').pop();
    return name.replace(/\.yml\.md$/, '').replace(/\.yml$/, '').replace(/\.md$/, '') || null;
}

export function toLink(id) {
    return `[[${id}.yml]]`;
}
