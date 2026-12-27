// Records reference each other with Obsidian wikilinks. Obsidian strips only
// `.md` from note names, so the note for `foo.icv.md` is `foo.icv` and the
// link Obsidian resolves is `[[foo.icv]]`; `[[foo.icv.md]]` is accepted too.
// Nothing else is: Obsidian would take `[[foo]]` to a note named `foo` that
// may be anywhere in the vault. Folders and `#heading` / `|alias` parts are
// ignored.

const LINK = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/;
const RECORD_NAME = /^(.+?)\.icv(?:\.md)?$/;

/** The record id a link points to, or null when the value is not a link to a record. */
export function parseLink(value) {
    if (typeof value !== 'string') {
        return null;
    }
    const m = LINK.exec(value);
    return m ? RECORD_NAME.exec(m[1].trim().split('/').pop())?.[1] ?? null : null;
}

/** Why `value` is not a link to a record, for a `use` that parseLink refuses. */
export function linkProblem(value) {
    if (typeof value === 'string' && LINK.test(value)) {
        return `"use" links to ${JSON.stringify(value.trim())}, which is not a record: links to records end with ".icv", as "[[some-block.icv]]"`;
    }
    return `"use" must be a wikilink such as "[[some-block.icv]]", not ${JSON.stringify(value)}`;
}

export function toLink(id) {
    return `[[${id}.icv]]`;
}
