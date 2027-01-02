// What the app is showing and has chosen, shared by app.html and its modules.

export const state = {
  definitions: null, pages: [], blocks: [],
  open: null,      // {collection, id, rev, yaml}
  dirty: false,
  // The sidebar's filter as typed, and compiled by /record-filter.js with what it knows of every record.
  filter: "", recordFilter: null, compiledFilter: null, filterIndex: null,
  // Archived files are left out of the sidebar until the chip under the filter shows them; on again at every reload.
  // The chip itself shows only once something is archived here, or while archived files are shown.
  hideArchived: true, archivedSinceLoad: false,
  // The files opened, oldest first, and the place of the open one, as in a browser's history.
  visits: [], visitAt: -1,
  previewTimer: null, previewSeq: 0, lastPreviewHtml: "",
  // Pages mode: the layout under way, {frame, inPlace}, and the newest HTML waiting for it to finish.
  pagedLayout: null, queuedPagesHtml: null,
  // Pages mode: how many pages the last layout took, {target, pages, stale?}; and while Shrink to N pages works, {done, total} layouts.
  pageCount: null, shrinking: null,
  // The file the preview stays on, {collection, id}, whichever file is open; null to follow the open file.
  pinned: null,
  // Whether the preview shows the pinned file; while false, it shows the open file and the pin waits.
  showingPinned: false,
  // What the last preview was rendered from (see Resolver#reads); null to render on any change.
  previewDeps: null,
  // The preview shows one long sheet or printed pages; the choice is remembered.
  previewMode: localStorage.getItem("iteratecv.previewMode") === "pages" ? "pages" : "sheet",
  // The preview sits right of the editor or below it; the choice is remembered.
  previewAt: localStorage.getItem("iteratecv.previewAt") === "bottom" ? "bottom" : "right",
  // Whether the notes beside the editor are folded; unfolded again whenever the preview moves.
  notesFolded: false,
  // A block previews alone or with all its variants; the choice is remembered.
  blockScope: localStorage.getItem("iteratecv.blockScope") === "variants" ? "variants" : "block",
  previewVariants: null,
  // Kept until the app is reloaded: one zoom level, and a scroll position per record and mode.
  previewZoom: 1,
  // Whether Fit asked the preview for its paper's width and awaits the answer.
  fitPending: false,
  previewScroll: new Map(),
  // Each collection's editor view (see EDITOR_VIEWS); the choice is remembered.
  editorView: {},
  // The open record's views other than text, by name, once shown: {container, instance}.
  structuredViews: {},
  // The entry each page's Write and Fields views show, by page id; kept until the app is reloaded.
  entrySelections: new Map(),
  // A block to locate once the preview is ready: {marker, resolve}; and the Pages frame's answer awaited: {request, resolve}.
  pendingLocate: null,
  locateReply: null,
  locateRequests: 0,
  // What Locate last said in the banner, so a later success can take it down.
  locateMessage: null,
};
