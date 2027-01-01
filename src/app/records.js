// How the app names records: as wikilinks, and as {collection, id}.

export const link = id => `[[${id}.icv]]`;
/** The id a wikilink such as "[[some-block.icv]]" names; "" for none. */
export const linkedId = text => (text || "").replace(/^\s*\[\[|\]\]\s*$/g, "").split("|")[0].replace(/\.icv(\.md)?$/, "");

export const sameRecord = (a, b) => a.collection === b.collection && a.id === b.id;
