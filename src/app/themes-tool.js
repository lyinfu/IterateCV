// The Themes tool: each theme laid out as printed on a page of its type, at its own
// sizes, and what /theme-check.js finds in that layout: the sizes a page can adjust,
// and the fonts its text is set in on this computer. It reaches the rest of the app
// through the functions given to connectThemesTool.
import { $, el, api } from "/ui.js";
import { measurePages } from "/preview.js";
import { SIZE_PROPERTIES } from "/adjust.js";
import { themeFindings } from "/theme-check.js";

let app;

/** `ctx`: showToolbar(title, ...actions), fileLink(text, record), and rerun(), which opens the tool again. */
export function connectThemesTool(ctx) {
  app = ctx;
}

const row = ({ level, message }) => el("tr", {},
  el("td", { className: `level-${level}`, textContent: level }), el("td", { textContent: message }));

/** The findings for one theme, laid out on a page of its type in `host`. */
async function themeSection(theme, host) {
  const section = (about, rows) => el("section", { className: "theme-check-theme" },
    el("h3", { textContent: theme.name === theme.id ? theme.id : `${theme.name} (${theme.id})` }),
    el("p", {}, ...about), rows.length ? el("table", {}, ...rows) : el("p", { textContent: "Nothing to report." }));
  const contract = `Contract ${theme.contract || "none"}`;
  try {
    const sample = await api(`/api/themes/${encodeURIComponent(theme.id)}/sample`);
    if (!sample.page) return section([`${contract} · no ${theme.pageType} page to check it on`], []);
    const layout = await measurePages(sample.html, { properties: SIZE_PROPERTIES, fonts: true, host });
    const findings = themeFindings({ contract: theme.contract, layout });
    return section([`${contract} · checked on `, app.fileLink(sample.page.title, { collection: "pages", id: sample.page.id })], findings.map(row));
  } catch (e) {
    return section([contract], [row({ level: "error", message: `Could not check it: ${e.message}` })]);
  }
}

export async function showThemes() {
  app.showToolbar("Themes", el("button", { textContent: "Run again", onclick: app.rerun }));
  const status = el("p", { role: "status", textContent: "Checking…" });
  // Where the pages are laid out: on screen, as browsers pause frames that are hidden, but out of view.
  const host = el("div", { className: "measuring-host", ariaHidden: "true" });
  const page = el("div", { id: "theme-check", className: "tool-page" }, status, host);
  $("#work").replaceChildren(page);
  const { themes } = await api("/api/definitions");
  // One at a time, so the pages do not compete for the computer while they are measured.
  for (const [index, theme] of themes.entries()) {
    if (!page.isConnected) return;
    status.textContent = `Checking ${index + 1} of ${themes.length}…`;
    page.insertBefore(await themeSection(theme, host), status);
  }
  status.textContent = themes.length ? "" : "No themes.";
  status.hidden = themes.length > 0;
}
