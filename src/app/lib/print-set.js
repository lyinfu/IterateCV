// A print set: pages printed together as one document, served at /print-set?p=<page>&p=<page>,
// and the set as the Print set tool keeps it (see print-set-tool.js).
// Each sheet of each page is a frame of its own (see print-set-page.js), so each page keeps its theme,
// language and sizes.

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

// Inside <script type="application/json">, only "</" could end the element early.
const jsonInHtml = value => JSON.stringify(value).replaceAll('<', '\\u003c');

const STYLE = `
@page { margin: 0; }
html, body { margin: 0; padding: 0; }
.print-set-sheet { display: block; border: 0; background: #fff; width: 210mm; height: 297mm; break-after: page; break-inside: avoid; }
.print-set-member:last-child .print-set-sheet:last-child { break-after: auto; }
@media screen {
  body { background: #e9e9e6; color: #222; font: 14px/1.45 system-ui, sans-serif; }
  .print-set-notes { max-width: 210mm; margin: 0 auto; padding: 16px 24px 0; }
  .print-set-notes p { margin: 0 0 8px; }
  .print-set-member { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px 24px 0; }
  .print-set-member:last-child { padding-bottom: 24px; }
  .print-set-sheet { box-shadow: 0 1px 6px rgba(0, 0, 0, .12); }
}
@media print { .print-set-notes { display: none; } }`;

/** The document for `members`, [{id, title}] in the order they print; `nonce` lets its own script run. */
export function printSetHtml(members, nonce) {
    const title = `Print set: ${members.map(m => m.title).join(' + ')}`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
<script type="application/json" id="print-set-members">${jsonInHtml(members)}</script>
<script nonce="${nonce}" src="/print-set-page.js" defer></script>
</head>
<body>
<div class="print-set-notes">
<p id="print-set-status" role="status">Laying out…</p>
<p id="print-set-safari" hidden><strong>Safari:</strong> choose your pages' size (such as A4) under <em>Paper Size</em> in the print dialog. Safari keeps a ¼-inch margin of its own, so sheets print at about 94%, as Print pages… does in Safari. For the exact size, print from Chrome or Firefox.</p>
</div>
<main id="print-set-sheets"></main>
</body>
</html>
`;
}

/** Where the set of pages `ids` prints, in that order; with `print`, it opens the print dialog once laid out. */
export function printSetPath(ids, { print = false } = {}) {
    const query = ids.map(id => `p=${encodeURIComponent(id)}`);
    return `/print-set?${[...query, ...(print ? ['print'] : [])].join('&')}`;
}

/** `ids` with `id` at `at` (the end when left out); a page already in the set moves there instead. */
export function withMember(ids, id, at = ids.length) {
    const from = ids.indexOf(id);
    const rest = ids.filter(other => other !== id);
    const place = Math.max(0, Math.min(from >= 0 && from < at ? at - 1 : at, rest.length));
    return [...rest.slice(0, place), id, ...rest.slice(place)];
}

/** `ids` with the page at `from` moved by `step` places, within the set. */
export function movedMember(ids, from, step) {
    const to = Math.max(0, Math.min(from + step, ids.length - 1));
    const moved = ids.filter((_, i) => i !== from);
    moved.splice(to, 0, ids[from]);
    return moved;
}
