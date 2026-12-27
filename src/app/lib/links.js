// Records reference each other with Obsidian wikilinks. Obsidian strips only
// `.md` from note names, so the note for `foo.icv.md` is `foo.icv` and the
// link Obsidian resolves is `[[foo.icv]]`. `[[foo]]` and `[[foo.icv.md]]` are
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
    return name.replace(/\.icv\.md$/, '').replace(/\.icv$/, '') || null;
}

export function toLink(id) {
    return `[[${id}.icv]]`;
}
