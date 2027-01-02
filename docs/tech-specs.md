# Technical Specifications
## Layout

```text
.
├── config.example.yaml   the settings template (general: dataDir, port, defaultTheme, defaultLang, trash; preview: otherVariantsOpacity; ui: theme; writer: font, colours, indent size)
├── config.yaml           your own settings, copied from the template; not tracked by git
├── src/app/
│   ├── app.html          the management UI
│   ├── app.css           its styles
│   ├── actions.js        the action registry: actions declared once, listed by id where they show
│   ├── ui.js             the DOM and server helpers app.html and its modules share
│   ├── builder.js        the page builder, loaded by app.html
│   ├── cleanup.js        the Retire and Trash tools
│   ├── compare.js        Compare, and replacing a block through it
│   ├── context-menu.js   the sidebar's context menu and the menus of Tools ▾, Save ▾, Links ▾ and the ▾ beside Pages, loaded by app.html
│   ├── diff-view.js      line diffs, side by side or inline, for the review and Compare
│   ├── form.js           the Fields view (form in the code): fields as a form laid out from the type's schema
│   ├── panels.js         the dividers between the sidebar, the editor and the preview
│   ├── page-adjust.js    the ▾ beside Pages on the preview bar: the page count, and Shrink to N pages
│   ├── paged-preview.js  sets up Paged.js, for the preview's Pages mode, Print pages… and one sheet of a print set
│   ├── preview.js        the preview: its bar, frame, zoom, pin and locating a block
│   ├── preview-frame.js  runs inside the preview's frame and talks to the app, in both modes
│   ├── preview-overlay.js the preview's hover box, Write button, double-click and locating
│   ├── print-set-page.js runs in a print set (/print-set): a frame for each sheet of each page, printed together
│   ├── print-set-tool.js the Print set tool (alpha): pages to print together, in order, and the sheets each takes
│   ├── records.js        record helpers: wikilinks and {collection, id}
│   ├── review.js         the review of a change set, loaded by app.html
│   ├── shortcuts.js      keyboard shortcuts: an action names its keys, and they run it
│   ├── sidebar.js        the sidebar: lists, filter, visits and each file's context menu
│   ├── text-editor.js    the editor for source text, such as the Raw view's
│   ├── themes-tool.js    the Themes tool: each theme laid out on a page, and what lib/theme-check.js finds
│   ├── state.js          what the app shows and has chosen, shared by app.html and its modules
│   ├── cli.js            serve | doctor | render | port | migrate | upgrade
│   ├── definitions/      the app's own definitions, named "_…", laid out as a database's: pages/_cv/
│   └── lib/              the server and the database code
├── test/                 the test suites (npm test)
├── docs/                 documentation; v1's is in docs/v1
├── legacy/v1/IterateCV/  the v1 Obsidian vault, kept for reference and the migrator's tests
└── example/db/           the database (an example one; point dataDir elsewhere for your own)
    ├── db.yaml           database format version, for upgrades
    ├── .icv-trash/       deleted records, while general.trash is on: <collection>/<time deleted>/<id>.icv.md
    ├── blob/             raw assets, served at /blob/...
    ├── data/
    │   ├── blocks/       <id>.icv.md, one record per file
    │   └── pages/        <id>.icv.md; what kind of page each is, is its `type`
    └── definitions/
        ├── blocks/<type>/ template.njk, schema.json, type.yml: a block type
        ├── pages/<type>/ type.yml, schema.json: a page type (none in the example)
        ├── themes/<theme>/ theme.yml, naming a layout and a style
        ├── schemas/      shared JSON Schemas, referenced by $id (e.g. "common#/$defs/date")
        ├── locale.yml    per-language labels for templates ("Present", date format, …)
        └── macros.njk    shared template macros
```

`example/db/` can also be opened as an Obsidian vault.

## Records

A record is an `.icv.md` file (an IterateCV record). Its data is the frontmatter. The body is reserved: the app keeps it but does not read it yet, and page types may give it a meaning later, so put notes in `remarks` rather than there. New records get a short Obsidian comment in it.

```markdown
---
type: employment
lang: en
fields:
  FormalName: Speedwagon Anti-Vampire Programme
  StartDate: 1938-03-01
metadata:
  created: "1938-03-01T08:00:00.000Z"
---
%% Managed by IterateCV: edit the properties above. %%
```

- **Flat collections:** a collection is one directory of records. What kind of record a file holds (a CV, a type of block) is in its data, never in where it is stored. Only files ending in `.icv.md` are records; **Doctor** reports any other `.md` file in a collection, since the app does not read it.
- **Ids:** an id is its file name without `.icv.md`. New ids are a slug of the title plus a random suffix: `speedwagon-7q2k9d`, `核心技能-7q2k9d`. Slugs keep letters and digits in any script, normalised to NFC and cut to at most 60 bytes. A title with no letters or digits (or no title) gives an id after the record's type, inherited through `use` for variants: `employment-7q2k9d`, `cv-3fr8ws`. Random suffixes don't collide across synced devices, and creating a record never overwrites an existing file. Don't rename files; change `title` instead.
- **Links:** records link with `"[[id.icv]]"`. Obsidian strips only `.md` from note names, so the note for `foo.icv.md` is `foo.icv`, and `[[foo.icv]]` is the link Obsidian resolves and shows as a backlink. `[[foo.icv.md]]` is accepted too, and nothing else: Obsidian would take `[[foo]]` to a note named `foo`, which may be anywhere in the vault, so the app does not read it as a link to the record either; neither names `[[foo.md]]`. A link that names no record is a warning that says how to write it. Quote links, because `[` starts a list in YAML.
- **Dates** are plain strings (`1938-03-01`, `1938-03`, `1938`). YAML timestamps are not parsed, so a schema can check them and they are written back unchanged.
- **Saving:** every write goes through a temporary file and a rename, and must quote the `rev` it read. If the file changed in the meantime (in Obsidian, say), the save is refused and the app offers to load the other version or overwrite it.
- **Metadata** is kept by the app, not by you: `metadata.created` is the time a record was created, in UTC (`2026-12-24T16:41:39.295Z`), written once and never changed (a copy gets its own). There is no "updated" time: the file's own modification time says that, and stays out of diffs. `metadata.archived`, written the same way, is the time it was archived (see [Archiving](#archiving)); an active record has none. Metadata is never rendered, inherited through `use`, copied into `references`, or moved by **Make block** and **Push into uses**.
- **Remarks, not comments:** records may be written by programs, which don't keep YAML comments. Notes go in `remarks` instead, which blocks, pages, sections and section entries all accept. Remarks are never rendered, inherited through `use`, or copied into `references`. The app shows them next to the editor.

## Blocks

```yaml
type: employment          # a block type: a directory in definitions/blocks
lang: en
title: Speedwagon         # optional: a label for lists; not rendered by the example templates
remarks: ...              # optional: your notes about this block
fields:                   # what is allowed is up to the type's schema
  FormalName: ...
content:                  # items, or {Heading: [items]}; headings starting with "-" are hidden
  - "An item, in **Markdown**"
  - Core Modules:
      - "Breathing Fundamentals"
```

### Variants: `use`

Keep one base block for an experience, and make variants that `use` it:

```yaml
# speedwagon-hamon-focus-7bqd3n.icv.md
title: Speedwagon (Hamon focus)
use: "[[speedwagon-anti-vampire-programme-2hx8c5.icv]]"
content:
  - "Identified a hidden Pillar Man threat, ..."
```

- `fields` override the base's one by one. A field set to nothing (`EndDate:`) overrides it to empty.
- `content` replaces the base's content as a whole.
- `type` is inherited. If both blocks set it, the types must match.
- Other keys (`lang`, `title`, …) override the base's. `remarks` and `metadata` belong to the record they are written in and are not inherited.
- A variant can itself be a base. A cycle is an error.

In the app, **New variant** creates one, and the sidebar lists variants under their base.

## Pages

A page has a `type`, which names its **page type**: what the page is and how it is rendered. Page types are definitions, see [page-types.md](page-types.md). The app's own is `_cv`; a page of a type that no definition has is listed but cannot be rendered. These keys are shared by every page type, and each type adds its own (`_cv` adds `sections`); the doctor reports any other:

| Key | |
| --- | --- |
| `type` | the page type: `_cv` |
| `title` | a human-readable name |
| `lang` | language code (`en`, `zh`, …), for labels, month names and `<html lang>`; defaults to `general.defaultLang` in `config.yaml` |
| `remarks` | your notes |
| `fields` | reserved for the page's own content (a letter's recipient, say), checked by its page type; a CV has none yet |
| `references` | copies that make the page portable, below |
| `options` | how the page renders: under `icv` what the app reads, such as `theme`; anything else for the theme, see [Options](#options) |
| `settings` | how the app treats the page, not page content: `references.exclude` |
| `metadata` | kept by the app, see [Records](#records) |
| `sections` | `_cv` only: the content, below |

`fields` hold what the page says, and `options` how it looks: keep content out of `options`.

```yaml
type: _cv
title: Joseph Joestar — Default (EN)
remarks: The everyday CV.
lang: en                  # picks labels and month names
options:
  icv:
    theme: default
sections:
  - title: EXPERIENCE     # optional
    remarks: ...
    options:
      icv:                # what the app reads; see Options
        sort: date        # a CV's default; or oldest, false (as written), or a rule, see Sorting
        compact: true     # adds cv-section--compact
        class: my-class   # extra class for the theme
    blocks:
      - use: "[[speedwagon-hamon-focus-7bqd3n.icv]]"
        fields:           # overrides for this page only, same rules as variants
          Location:
      - type: employment  # a block written in the page
        fields: { FormalName: Another Company, StartDate: 2026-01-01 }
      - raw: "Markdown, rendered as is"
settings:
  references:
    exclude:
      fields: [Mobile, profile.Address]
references:
  "[[speedwagon-hamon-focus-7bqd3n.icv]]": { type: employment, fields: ..., content: ... }
```
`options` are usually part of data, e.g. variables for this page. `settings` are usually not part of data but change system behaviour.
Block templates get their section's options in effect as `options`, the page's included (see [Options](#options)), so a template can be switched per page or per section with parameters of your own.

### Sorting

A section's blocks are sorted by its `options.icv.sort`, or its page's, or the page type's default (a CV's is `date`); see [Options](#options):

```yaml
sort: date                    # a CV's default (also true): newest first by each type's start date, or its date when there is none (see roles in block-types.md)
sort: oldest                  # oldest first
sort: false                   # as written (also none, or empty)
sort: -EndDate                # by a field; "-" is descending
sort: [Priority, -StartDate]  # several fields: each one breaks the ties of the one before
sort:
  - by: [EndDate, EventDate]  # the first of these fields that has a value
    order: desc               # asc (default) or desc
    missing: first            # blocks without a value: last (default) or first
```

- **Comparing values:**
  - Values that look like dates (`2020`, `2020-03`, `2020-03-01`) compare as dates, and numbers as numbers.
  - Other text compares in the page language's alphabetical order (pinyin for `zh`), with numbers inside text in numeric order (`Item 9` before `Item 10`).
  - In ascending order, dates come first, then numbers, then text.
- **Ties and blocks without a value:** blocks that tie, and blocks with no value for any of the fields, keep the order they are written in. Raw entries have no values.
- **Ongoing jobs:** an ongoing job has no `EndDate`, so "latest end first" is `{by: EndDate, order: desc, missing: first}`.
- **Bad rules:** a section whose rule is not valid keeps the written order, with a warning.
- **Build view:** the Order menu shows a rule as "By …". It keeps the rule until you pick another order.

A rule is part of the page, so a portable copy sorts the same way in any database.

### Portable pages: `references`

A page usually only references blocks, but it can also carry a copy of each block it uses, resolved through every `use`. A page with copies renders on its own: a block missing from the database falls back to the copy, with a warning. When the database has the block, the database wins, and a copy that differs from it is flagged as out of date. Copies that no section uses are flagged by the doctor.

- `settings.references.exclude` says what the copies leave out: `fields` lists field names, each either a name (in every type) or `type.field`, and `types` whole block types, which get no copy. As in v1 (`hiddenMeta`, `hiddenTypes`), it changes only what is written into `references`: in the database, the page still renders those fields. To hide a field when rendering, override it with an empty value in `sections`. Excluded fields don't count when checking whether a copy is out of date.
- A page with references is **portable**: it still links its blocks, so it can go somewhere else, such as a conversation with an AI, and come back with its links intact. An unlinked page (below) is **standalone**: it holds its blocks and links nothing.
- **Add references** (**Refresh references** once the page has them), in **Links ▾**, rewrites only the `references` key; everything else in the file stays as written. It shows the change for review first (see [Change sets](#change-sets)), and says so when the references are already up to date.
- **Remove references** takes the key out again, once the copies have served, after a review; the page keeps its links. It is unavailable when the page has none.
- For a portable copy, **Duplicate** the page, then add references to the copy; `node src/app/cli.js port <page>` writes one to a file.
- **Unlink blocks** freezes a page in place: each entry that uses a block becomes a block written in the page, the block as the database resolves it with the entry's overrides on top, so the page renders as before but no longer changes when those blocks do. The blocks themselves are kept, and so are the entries' remarks; the blocks' remarks stay in the blocks. Nothing then links, so `references` are removed. A block missing from the database is written from the page's copy (without any excluded fields, with a warning); one with no copy stays linked, and the references are refreshed for it. It is shown for review first, and works on archived pages too, as the way to keep one exactly as sent.

## Block types and themes

A block's `type` names its **block type**, a directory in `definitions/blocks/` with a Nunjucks template, an optional JSON Schema and an optional `type.yml` (name, labels, the data new blocks start with). A page's `options.icv.theme` names its **theme**, a directory in `definitions/themes/` with a layout and a style; a theme lays out one page type, can replace some block types' templates, and `extends` another theme. A page's `type` names its **page type**, a directory in `definitions/pages/`. Names starting with `_` are kept for the app's own definitions, in `src/app/definitions/`.

A page type defines a **theme contract**, and a theme states the version it follows: what it takes from the app, so the app can change a page without knowing the theme's CSS. Version 1, the base part, is for any page type of paged documents: the sizes a page can adjust as `--icv-*` properties, which a page sets with [`options.icv.adjust`](#adjusting-sizes) and [**Shrink to N pages**](#adjusting-sizes) works out. **Tools → Themes** [checks](themes.md#checking-a-theme) that a theme follows it.

- [block-types.md](block-types.md): the `definitions/` folder, writing a block type, labels, filters, macros, and the HTML classes themes rely on
- [themes.md](themes.md): `theme.yml`, `extends`, the layout and styling, the contract, and checking a theme
- [page-types.md](page-types.md): `type.yml` and `schema.json` of a page type
- [built-in-types.md](built-in-types.md): the app's own block types, named as in JSON Resume

## Upgrading the database

A new database is only `db.yaml`, at the app's format: `init`, or `serve` when `general.dataDir` is an empty folder, writes it (files the system leaves, such as `.DS_Store`, don't count), and opening it makes `data/blocks` and `data/pages`. A folder that is missing, or has other files, is left alone with the reason, since it may be a typo in `dataDir` or someone's files; one holding `.obsidian` is pointed to `migrate`.

`db.yaml` holds the database's `format`. The app opens only its own format: a newer one is refused, and an older one has to be upgraded first with `node src/app/cli.js upgrade`.

- **Review first:** `upgrade --dry-run` runs every step on a scratch copy and prints what it would change (files moved, created, deleted, and a diff of each file written), followed by the checklist below. The database is not touched. A database that holds symbolic links is refused, since the scratch copy and the backup would keep the links and so write through them; one reached through a link is upgraded where it really is. `--as-patch <file>` writes the changes to a file instead, as a patch in git's format (folders that move are listed file by file), for a diff viewer or for `git apply`. Outside a git repository, run `git apply <file>` in the database folder. Inside one (a vault kept in git, say), run it from the repository's top folder as `git apply --directory=<the database folder's path in the repository> <file>`: run in the database folder, git skips every file and still reports success. Notes on files (one written out whole, say) are at the top of the patch, where `git apply` skips them, and printed too.
- **Checklist:** `--apply` asks you to confirm each item before anything is written: the backup folder is outside every Obsidian vault (or the vault would see every record twice), the vault that holds the database is backed up, and Obsidian and anything else that edits the database are closed. The list is in `src/app/lib/upgrade/checklist.js`, and a step can add items of its own (`checks`). The vault is the nearest folder at or above the database that holds `.obsidian/`; when none is found, the item still asks about one.
- **Backup:** `--backup <folder>` is required with `--apply`. It must exist and be outside the database and any vault found above it. The database is copied into it as e.g. `db.format-1-backup-2026-12-27` before the upgrade starts.
- **Formats so far:** format 2 renamed `meta` to `fields` (and `settings.hiddenMeta` to `hiddenFields`), `meta/` to `definitions/` and its `types/` to `blocks/`, and `.yml.md` files to `.icv.md` with `[[id.icv]]` links (from `[[id.yml]]`, `[[id.yml.md]]` and `[[id]]`); it added `metadata.created` to every record whose frontmatter can be read (from its file's time; other keys already under `metadata` are kept) and `pageType` to every theme. Links are renamed only when they name one of the database's records; `[[id.md]]` links, which format 1 also read, are no longer read and are left as they are. Your templates are changed where they read `block.meta`; notes outside the database that link to records are not changed. Format 3, in the database's pages and those in the trash, moved a page's `settings.hiddenFields` and `settings.hiddenTypes` to `settings.references.exclude.fields` and `.types` (comments inside `settings` are not kept; a page that still has the old keys, brought back from elsewhere, is told their new names), put the options the app reads under `options.icv` (a page's `theme`; a section's `sort`, `compact` and `class`, with an empty `sort`, which meant date order, written `sort: date`) and the templates that read them (those under `definitions/`, the files themes name wherever they are in the database, and what those import or include; a template that read a key a page also sets for itself is noted), wrote `theme: default` into pages that had no theme and used the database's own `default` theme, unless `config.yaml` names another default (the app's is now `_default`), named the page type `cv` `_cv` in pages and themes, and gave each block type the [roles](block-types.md#roles) of the fields the app used to read by name (`FormalName`, `StartDate`, `EndDate`, `EventDate`) that its skeleton, schema or blocks have.
- **Steps:** each step takes one format to the next (`src/app/lib/upgrade/`). It plans its changes from the files as they are, the runner adds the `format` bump in `db.yaml` (comments kept), and each change is applied in order. A file that is not as planned (edited in Obsidian meanwhile, say) stops the upgrade, and the error names the backup.

## Fault-tolerance mechanism

Unknown types, broken links, cycles, schema violations and template errors become warnings. The broken block shows as a red box, in print as well, so a bad CV is never exported silently. The app shows warnings next to the editor, and **Doctor** (or `node src/app/cli.js doctor`) checks every record.

## The app

- **Pages open in a Build, a Write, a Fields or a Raw view**, with a switch above the editor; the choice is remembered, and Build is the default. In the Build view you can:
  - add a section (**+ Section**) and edit its heading in place;
  - on each block, **×** removes it from the page (the block itself is kept), and **⋯**, or a right-click on the row, opens its other actions: **Open block**, **Write bullets** (the Write view on the entry), **Edit fields** (the Fields view on the entry), **Make block…** (below) and **Edit in Raw**. A row says in one line what the entry is: its type, then whether it overrides fields or is written in this page, and *note* when it has remarks, shown on hover;
  - on each section, set its order with the menu on its heading, and **⚙** shows its other settings, one per line, or hides them again; the ⚙ is marked, and its tooltip names them, while any is set. **×** removes the section, asking first when it has blocks, and **⋯** (or a right-click on the heading) has **Edit in Raw**;
  - drag blocks from the list on the left into a section;
  - drag the ⋮⋮ handles to reorder blocks, within or across sections, and to reorder sections;
  - set a section's order: newest first (the default), oldest first, or as arranged. Sections sort by date by default, so a new arrangement only shows in the CV once the section is set to "As arranged"; the Build view says so when you reorder a sorted section;
  - set how a section is laid out, in its settings: **Compact** (`options.icv.compact`) and a **CSS class** (`options.icv.class`) for styles of your own. The order and Compact show what the section has in effect, its page's or the defaults unless it sets its own; a setting that matches what the section would have anyway is taken out, and options left empty are taken out too;
  - **Undo** the last change;
  - **Make block…**: turn an entry's overrides, or a block written in the page, into a block of its own, which the entry then uses (below).

  Field overrides, and the page's title, language, remarks and theme, are edited in the Fields view (below); other overrides, a section's remarks and the theme's own options are edited as text: **Edit in Raw**, in each section's and block's ⋯, switches to the Raw view at its line. Build view changes rewrite the page's YAML in the server's format and are unsaved until you **Save**, like typing; just switching views changes nothing. If the YAML cannot be read, the Build view says so and points to the Raw view. A block dropped on the Raw view inserts its link.
- **Blocks open in a Write, a Fields or a Raw view**, with the same kind of switch; the choice is remembered, and Write is the default. A block linked from a notice in the Write or Fields view, such as the block an entry or a variant inherits from, opens in that same view. **+ New** under Blocks asks for the type, a name and a language, and shows the chosen type's description and fields (required ones starred; a long list scrolls within a bounded box, which takes the focus for scrolling from the keyboard), then opens the new block in the Fields view, where everything can still be changed. The block starts with `title` (the name, or *Untitled*), `type`, `lang` and the type's skeleton, whose empty dates are written empty (null). The Write view shows `content` as a Markdown list in a prose font, with spellcheck:
- **The app's own definitions are marked *(built-in)*, and listed after your own,** wherever block types, page types or themes are listed to choose from: the **+ New** dialogs for blocks and pages, and a page's **Theme** in the Fields view.

  ```markdown
  - An item, in **Markdown**
  - Core Modules
    - Breathing Fundamentals
  - -Notes
    - Old wording, hidden
  ```

  - A bullet with indented bullets under it is a heading, so the list maps to `content` both ways, order included. Deeper bullets join the heading above them; an empty bullet under a heading keeps a heading with no items yet. Lines that are not bullets continue the bullet above them, and blank lines and empty bullets are dropped. `*` and `+` bullets are read too, for pasting.
  - Enter starts a bullet at the same level, and on an empty bullet moves it out a level or ends the list; Shift-Enter continues a bullet on a new line; Tab and Shift-Tab nest and un-nest the selected lines, and Esc then Tab moves the focus on (in the Raw view too, where Tab indents). Edits go through the browser's own undo.
  - Alt-↑ and Alt-↓ (⌥↑ and ⌥↓ on a Mac) move the bullet at the caret past the one above or below it, with its own lines and the bullets under it; a bullet stays under its heading, and blank lines between bullets stay put. Undo takes a move back.
  - Typing rewrites only the `content` key of the YAML, in the server's format, leaving the other keys and comments as written, and only when the content changed: a blank line or a re-typed bullet changes nothing. Numbers in `content` are written back as text, and an entry with several headings is split into one per heading, which renders the same.
  - A status line counts the bullets the CV shows and the characters of the bullet at the caret, or the items of a heading.
  - A variant with no `content` of its own shows the bullets it inherits, read-only, from its base's saved file, and the notice above them names that block as a link that opens it: **Override** copies them into the variant to change them. Inherited bullets the view cannot show are copied as they are, to edit in the Raw view. A variant with its own bullets has **Use inherited**, which removes them.
  - Content the view cannot show without changing it (items nested deeper, values other than text, a multi-line item that looks like a list) is left to the Raw view, and the Write view says so.
  - Saving, here or in the Raw view, keeps the caret where it was.
  - The `writer` settings in `config.yaml` set its font family and size, its text and background colours for the light and the dark theme (empty: the app's own), and `indentSize`, how wide a nesting level looks, in spaces. The view shows each level as a tab, sized by CSS `tab-size`; the YAML is written the same whatever the setting. Read-only bullets (inherited ones) are shown in a mix of the writer's text and background colours, so they stay readable on any background.
- **A page's Write view** shows the bullets of one entry at a time, in the same editor as a block's. A menu lists the page's entries grouped by section (an untitled section as "Section N, untitled"), each with what its bullets are: *inherited* from the block it uses, its *own bullets* (overridden for this page only), or *in this page* for a block written in the page. Raw Markdown entries are listed but cannot be picked in the menu; asked for from the preview's Write button, one is shown with a notice and a **Raw** button to its line. **‹** and **›** step to the entry before or after that can be written, across sections.
  - An entry that uses a block shows that block's bullets, read-only: **Override** copies them into the entry, for this page only, and **Use inherited** removes the entry's own again. The block itself is not changed; to change it, open it.
  - Typing rewrites only the entry's `content` lines, leaving the page's other lines and comments as written. An entry written in flow style (`- {use: …}`), or with `content` on its first line, is rewritten whole instead, and failing that the page is, as the Build view does.
  - The entry shown is kept per page until the app is reloaded, and follows the entry when entries are moved, here or in the other views; when it is gone, the nearest entry is shown. The Fields view shows the same entry.
- **The Fields view** shows `fields` as a form, laid out from the type's schema (see [block-types.md](block-types.md#schemajson-optional)). For a page it has two parts, each folded or unfolded with its heading, which the app remembers: **This page**, the page's own details, on top, and **Entries** below it, one entry at a time, picked as in the Write view, each listed with how many fields it sets of its own. **Edit fields**, in the Build view, unfolds Entries on the entry.
  - **This page** edits the page's `title`, `lang` and `remarks`, and `options.icv.theme`, a choice from the themes for its page type. Each is taken out when it is emptied, as a page needs none of them: an empty language or theme is the app's default, which the form names. Only the keys that change are rewritten; the theme rewrites `options` (its other options are kept, comments in it are not), and `options` left empty are taken out.
  - The schema's fields come first, in its order, one that needs a value marked with * (required and not allowed to be null: as in JSON Schema, a required field that may be null only has to be written, even empty), then **Other fields**: the ones it does not list, and **+ Field** to add one, unless the schema closes `fields` with `additionalProperties: false`. A type without a schema has only other fields, all edited as text.
  - Each field is edited by what its schema allows: text (a string, a number, or both), a partial date, a choice from an `enum`, a checkbox for a boolean, or a list of text, one input per item, with **×** to remove one and **+ Item** to add one; an emptied item is empty text (`''`), not removed. Anything else (a mapping, a list of mappings, an `anyOf` of different shapes), or a value its input cannot hold, shows a summary and a **Raw** button to its line.
  - In a variant, or an entry that uses a block, a field it does not set shows the inherited value, dashed and read-only, with **Override**, which copies it in to change it. One it sets has **Use inherited**, which removes it. A field set to nothing overrides the inherited value with nothing. A field with nothing to inherit is typed in directly. In a block that uses none, a field it writes has **Remove**, which takes it out of the file, so it is not written at all. A required field's **Remove** is unavailable, and says why, since no block could set it instead; emptying it is still possible.
  - Typing rewrites only the `fields` key (of the block, or of the entry), and in it only the fields whose values changed, leaving the other keys, fields and comments as written (a `fields` written inline, `{ … }`, is written anew). A value that still reads as it was is written as it was, so `5` stays a number and `"5"` text. What is typed in a field that takes numbers (a number-only field, one whose schema allows text or numbers, or one the schema does not list) is written as a number when it is a plain number, written just as the number prints (`56`, `-3`, `1.5`), as the Raw view reads it; anything else is kept as typed, as text, so `007`, `1.50` or `+44 1234` are not changed into numbers, and a number-only field says what it wants instead. An emptied input is always written `Field:`, as deleting a value in the Raw view gives, whatever the schema; one that was not written before is not written again. Empty text (`Field: ""`, from the Raw view, say) is kept until the field is edited, and its input says *empty*, so it is told apart from `Field:`, which shows as an empty input. A new `fields` key goes before `content`.
  - Under each field, the problems its schema finds in it on its own (required, a date's form, `pattern`, `minLength`, `maxLength`, a choice) show as you type; the whole block is still checked when it renders, in the warnings.
- **Locate**, in the Write and Fields views of a block or a page, scrolls the preview to the block of the bullets shown, near the top as far as the preview scrolls, and flashes it, every part of one split across pages. The preview is searched as it is shown: a block is found in its own preview, among its variants, or in a pinned page that uses it; a page's entry only in that page's preview, since entries are told apart by their place in the page. When the pinned file is shown and the block is not in it, the banner says so and offers **Show current file**, which switches the preview to the open file, keeping the pin, and locates the block there. While the preview is loading, or Pages mode is laying out, Locate waits for it.
- **The UI theme** follows the system by default; `ui.theme` in `config.yaml` sets it to `light` or `dark` instead. The server writes these settings into the app's head as it serves it, so the app opens in the right colours. Setting values are checked when the config is read and go into the CSS as written, so they cannot contain `;`, `{`, `}`, `<`, `>` or `\`. A change takes effect when the app is restarted and reloaded.
- The sidebar's head (the title with **Tools ▾** and **Doctor**, then the filter with **‹ ›** beside it) stays in place as the lists scroll, and so do the title of the section being scrolled (**Pages** or **Blocks**, with its **+ New**) and the heading of its type, below it, until that section or type ends. The filter shows the pages and blocks that match what is typed (below); a block that does not match stays, muted, when a variant of it does. Enter opens the first item; **×** in the filter, or Escape, clears it (Escape first closes the filter's help when it is open).
- **Filtering the sidebar:** the filter's language follows [Obsidian's search](https://obsidian.md/help/plugins/search). Plain words are all most days need, so the rest is kept out of the way: **?** at the end of the filter lists its operators and some examples, and clicking one adds it to the filter. Escape or a click elsewhere closes the list.

  | Filter | Matches |
  | --- | --- |
  | `hamon academy` | records whose title or file name contains every word, in any case |
  | `"hamon academy"` | a phrase, spaces included |
  | `-word`, `-(…)` | records the term does not match |
  | `a OR b` | either; terms side by side are joined first, and parentheses group |
  | `file:`, `title:` | the file name, or the title, contains the value |
  | `type:` | the type's id or name contains the value (`type:employ`, `type:CV`) |
  | `lang:zh` | the language is `zh`, or a variety of it (`zh-TW`) |
  | `is:page`, `is:block` | pages, or blocks |
  | `is:base`, `is:variant` | blocks that variants use, or blocks that use another |
  | `is:unused` | blocks no page or variant uses |
  | `is:archived` | archived records, which the sidebar otherwise hides (see [Archiving](#archiving)) |
  | `uses:`, `used-by:` | records that use, or are used by, a record whose id or title contains the value |
  | `[Field]`, `[Field:]` | a field is set, or is not (empty counts as not set); for a block, the fields it resolves to |
  | `[Field:value]` | a field contains the value; any item of a list; a quoted value may hold spaces |

  Operator and field names are read in any case, and an operator's value may be quoted (`title:"(Hamon focus)"`). A word that only looks like an operator (`foo:bar`) is a word. Nothing typed half-way holds the lists back: an operator with no value yet, a quote or parenthesis left open, a stray `)` or a lone `-` match as if they were not there. An `is:` the filter does not know shows a note under the filter and matches nothing.
- **‹** and **›** go back and forward through the files opened, as in a browser, skipping files deleted since. The history lasts until the app is reloaded.
- In the sidebar, ↑ and ↓ open the neighbouring item; ↑ from the first item returns to the filter, and ↓ from the filter opens the first item.
- On a sidebar item, ← and → open the first item of the previous or next type (CV, Award, Skill…), across Pages and Blocks, and comma and period go back and forward, as **‹** and **›** do. They also work with the full-width `，` `．` and the ideographic `、` `。` that other input methods type.
- **Context menu:** right-click a sidebar item, or press the context menu key or Shift+F10 on it, for what can be done to that file without opening it: **Open**; **Pin in preview** (**Unpin from preview** for the pinned file, or **Show pinned in preview** while the preview shows the current file); **Open in new tab**, as **Sheet view** or **Pages view** (for a block, also each with all its variants), which open the saved file as Open in tab does, laid out but not printed; for a block, **Copy link**; **Compare with…**, which opens Compare with the file on the left, or while Compare is open, **Set as left** and **Set as right** under a **Compare** heading; **Duplicate**, and for a block **New variant**; **Archive** (**Unarchive** for an archived file) and **Delete**. The toolbar's actions of the same names work as these do, on the open file. Duplicate and New variant open the file they make, so they first ask about unsaved changes; Delete of another file leaves the open one as it is. Actions that need a look at the result first (Push into uses, Replace with…, the references, Unlink blocks) stay in the toolbar's **Links ▾**. The arrow keys, Home and End move through the menu, Enter runs an item, and Escape or Tab closes it and returns the focus to the item.
- The editor previews unsaved changes live: editing a block updates the preview of that block, and editing a page updates the whole CV.
- Leaving a file with unsaved changes (opening another, **+ New**, **New variant**, a tool) asks **Save your changes?**: **Discard**, **Stay** or **Save**, the default. The *review the unsaved changes* link shows them as a diff with **Revert**, **Cancel** and **Save**: Revert and Save answer as Discard and Save do, and Cancel returns to the question. **Review…**, under the **▾** beside **Save**, shows the same diff at any time. If saving fails (invalid YAML, a file changed elsewhere), the file stays open with the reason.
- **Links ▾**, in the toolbar, holds what changes how the open file links to others, each reviewed before it is applied: for a block, **Push into uses** and **Replace with…**; for a page, **Add references** (or **Refresh references**), **Remove references** and **Unlink blocks**. It is one menu button, with no action of its own. An item that cannot run is greyed out, its tooltip saying why (*Nothing uses this block*), so the menu keeps its shape; in this menu and every other, such an item is still reached with the arrow keys and announced as unavailable, with its reason, and choosing it does nothing.
- **Tools:** **Tools** in the sidebar's head shows every tool, by section, each with what it does; the **▾** beside it lists them as a menu. **Doctor** beside them opens the Doctor directly, and hides when the sidebar is too narrow for it. A tool takes the toolbar and the work area, with no file open, so opening one first asks about unsaved changes. The tools are listed in one place in `app.html`, `TOOL_SECTIONS`, which the page and the menu both read.
- **Compare** (a tool) shows the text of two files, as the text view shows it, as a diff from left to right. Drag a page or block from the sidebar onto either side, or use the sidebar's context menu. **Swap sides** and **Clear** are in the toolbar, and **×** clears one side. Pages, blocks, or one of each can be compared. Opening a file leaves Compare, which keeps its two files until the app is reloaded; a file changed elsewhere updates the diff, and a deleted one clears its side. Rebuilt after a change, Compare keeps the keyboard focus on the control it was on, or on itself when that control is gone.
- Double-click a block in the preview to open it. Hovering shows a dashed box around each block, blocks written in the page included, although only stored blocks open, Clicking a block, any block, outlines it and shows a **Write** button beside it (inside its top-left corner when there is no room on the left). In a page's preview it opens the page's Write view on that entry, to override its bullets for this page only; in a block's preview, that block's Write view. When the preview shows another file than the open one, such as a pinned page, that file is opened first, asking about unsaved changes. The button is a small outlined tag that fills in on hover. Since the preview is for reading, it goes when the pointer leaves the block and the button, as the dashed box does, after a short grace period so a quick or slanted move onto the button keeps it (the margin between them counts as the block), and at once on a click elsewhere or Escape; it moves with its block as the preview scrolls.
- **Pin:** a button above the preview keeps it on the open page or block while you open others, as **Pin in preview** in the sidebar's menu does for any file. The button then becomes **Current file**, **Pinned:** and the file's name, and **×**: the first two switch the preview between the current file and the pinned one, keeping the pin, and × removes it. While the preview shows the current file, it follows whatever file is opened; pinning a file shows it. The pinned preview still follows unsaved edits of the open file, when the pinned file uses it, directly or through a `use` chain, or when it is a member of the family shown with All variants; it marks the open block in that family when it is a member. Open in tab, Print pages…, All variants and the scroll position go with the pinned file. The pin lasts until the app is reloaded, or until the pinned file is deleted.
- The preview renders again only when something it was rendered from changes: each preview lists the records it read (`deps`), and a change to any other record, saved or typed, leaves it as it is. A block that joins the family shown with All variants, by a `use` of one of its members, is the exception: change events for blocks name the block they `use`. A render that gives the same HTML does not reload the frame.
- **All variants:** for a block, a toggle button above the preview shows it alone (off), or its whole family (on): the base at the top of its `use` chain and every variant below it, one section each, the open block marked and the others dimmed (not in print) to `preview.otherVariantsOpacity` in `config.yaml`, 0.65 by default. The family is built as a page in memory, never saved, so it follows unsaved edits, including a changed `use`. The notes list each member and the pages that use it. The choice is remembered. If the open block's file was deleted elsewhere, it belongs to no family, so it is shown alone with a warning; **Duplicate** then saves the editor's text under a new id.
- **Sheet or Pages:** a switch above the preview shows the CV as one long sheet, or split into pages as printed; the choice is remembered. For the open page, the **▾** beside Pages says how many pages it takes and offers [Shrink to N pages](#adjusting-sizes). Pages mode runs [Paged.js](https://pagedjs.org/) inside the preview, so the theme's `@page`, `@media print` and `break-*` rules apply. In both modes the preview's frame runs scripts in a sandbox without same-origin access, so the app never reaches into it and they talk by messages only. `preview-frame.js` runs inside it: it mounts the overlay from `preview-overlay.js` (the hover box, the Write button, double-click, and locating blocks for **Locate**), restores and reports the scroll position, and says when the frame is ready: in Sheet mode once its document has loaded, in Pages mode once `paged-preview.js`, which prepares Paged.js, has laid it out, with the number of pages. In Pages mode it also measures the layout when asked, for **Shrink to N pages** and **Tools → Themes**: the first page's margins as `@page` set them, the value the page gives each `--icv-*` size and whether changing it moves anything, and for Themes the fonts its text is set in. Safari delivers no events from a frame without scripts to the app, which is why Sheet mode runs them too. Both are classic scripts, since the frame cannot load modules. After Locate, and when laid-out pages are swapped in, the frame scrolls a pixel and back, which makes Safari paint what it would otherwise leave blank. It also keeps rules like `span + span::before` as written, because Paged.js would drop their pseudo-element, and stops the justified last line Paged.js gives an element split across pages from spreading to everything inside it (a section split between its blocks).
- **Resizable panels:** dividers between the sidebar and the editor, between the editor and the preview, and above the notes (warnings, used by) under the editor can be dragged, or moved with the arrow keys once focused; they announce their size to assistive technology. The sidebar also gives way when the window is too narrow for it, the editor and the preview. Double-click one to reset it. The widths are remembered, and the preview never gets narrower than 360 px however the window is resized.
- **Zoom** (− / % / +, the % resets to 100%) scales the preview frame from outside, so it needs no access to the preview's document. The zoom level, and the scroll position of each record in each mode, are kept until the app is reloaded, so updates and reopening a record don't lose your place. In Pages mode an update is laid out in a second frame under the one shown, so a long family doesn't stream past while Paged.js works: once laid out, the frame says so by message, the app answers with the remembered position (scrolling done meanwhile included), and the new frame replaces the old once it is there; shown, it scrolls a pixel and back, without which Safari leaves a frame scrolled out of sight unpainted until it is scrolled by hand. **Laying out…** shows in the preview's bar until then. One layout runs at a time; updates made during it wait, and only the newest is laid out next. A layout that stops after an error, laying out no page for 1.5 s, is shown as it is, so it can't hold back later updates; errors Paged.js gets past change nothing. A first layout, with nothing shown and the position at the top, appears page by page as before. The frame reports its position by message from then on.
- **Open in tab** and **Print pages…**, in the preview's bar, open the saved page or block on its own. Printed from Open in tab, the page leaves the page breaks to the browser's print engine, which may break pages differently from the Pages view. Print pages… opens `/render/:page?pages&print`: the page laid out by Paged.js as in Pages mode, which opens the print dialog once laid out, so each sheet prints as one page. For a block they open its saved preview, alone or with its variants as the preview shows it: `/render/block/:block`, with `variants` added to the query for All variants (and `theme` or `lang` to override the defaults).
- **Duplicate** saves a copy of the open block or page under a new id. Only `title` changes, to "… (copy)", or is added at the top if there was none. Everything else is copied as written, including the body. It copies the saved file, not unsaved edits. Blocks that `use` the original, and pages that reference it, keep pointing at the original.
- The app follows changes made outside it, in Obsidian or a text editor: the lists and preview update, and an open record reloads unless it has unsaved edits.
- The server listens on 127.0.0.1 only, accepts only `localhost` Host headers, and takes writes as JSON only, so web pages can't drive it.
- A rendered page holds HTML from its records (Markdown lets HTML through), which may come from elsewhere, such as a portable page. So it never runs in the app's origin: the preview's frame is sandboxed, and `/render` (**Open in tab**, **Print pages…**) is served with a Content-Security-Policy `sandbox`, which gives the page an origin of its own. Nothing in it can reach the API or storage. Only the app's own scripts run there (Paged.js, and in the preview the frame's own), allowed by a nonce new for each page; a script or event handler in a record's HTML, or in a theme's template, does not run, so nothing can read the page and send it out. Images in records still load and links still open (outside the sandbox), so they can make requests, but without a script they cannot read the page. Since its origin is not the app's, a font from `/blob/` loads only because fonts (`.woff`, `.woff2`, `.ttf`, `.otf`) are served to any origin (`Access-Control-Allow-Origin: *`): a website that knows a font's path can read it from the app, as it can show an image. Themes are not sandboxed on the server: a template can run code there, so use only themes you trust.

### Archiving

**Archive** retires a page or a block without deleting it: the record keeps everything, and only `metadata.archived` is added, set to the time. **Unarchive** removes it again. Both are in the toolbar and the sidebar's menu, and both are planned as change sets (operation `archive`); one that changes a single file is applied at once, with its notes in the banner.

- **Variants:** archiving a block takes along its variants, at any depth, that nothing active uses: a variant goes when no active page uses it and each of its own variants is archived or goes too. Then the change set is shown for review first, with **Also archive its N variants** ticked; unticking it shows, and applies, the block archived alone. Variants still in use stay active and keep inheriting from it.

- **Links keep working.** Archiving is a label, not a freeze: an archived block still renders in the pages and variants that use it, an archived block can `use` an active one, and an archived page can use active blocks, whose changes it then shows.
- **Read-only:** an archived record opens with an *Archived* tag in the toolbar, and its Build, Write and Raw views change nothing: the Build view has no handles, removal, **+ Section** or **Make block…**, and shows section settings without changing them, the Write view no **Override** or **Use inherited**, and the Raw view is read-only. **Push into uses**, **Replace with…** and adding or removing references, which would rewrite it, are left out of **Links ▾** (gone altogether for a block), while **Unlink blocks** stays, to freeze it; **Duplicate** makes an active copy (a copy gets new metadata).
- **Notes:** an active page that uses an archived block, directly or through a base it inherits from, says so in the notes beside the editor, and so does an active variant whose base is archived. Rendering is not changed, so what prints stays the same. An archived record gets no such notes.
- **Sidebar:** archived files are left out of the lists by default. **Archived hidden (N) ×** under the filter shows them, marked *archived*, and **Hide archived** leaves them out again; the lists hide them again whenever the app is reloaded. The chip is there only once something has been archived in the app since it was loaded, or while archived files are shown, so a file just archived can be found again; otherwise `is:archived` or **Tools › Retire › Browse the archive** shows them. Typing `is:archived` in the filter shows them whatever the chip says, and the chip hides while it does; the lists are then in the order files were archived, newest first, and so are the variants under each block. An archived base with active variants stays, muted, above them, as for any base that does not match. Locating a hidden file (**Locate in the sidebar**) shows archived files.

### Change sets

An operation that changes files beyond the open one is planned first, as a change set, and shown for review: each file it creates, changes or deletes, with a diff of its frontmatter (long lines wrapped, long unchanged stretches folded), and the plan's notes and warnings. Every file starts expanded, deleted ones included. Within a changed line paired with its new version, the changed words are highlighted on each side, when at least half the words are the same; otherwise the lines are taken as unrelated and only coloured whole. Focus starts on the dialog's heading, not on **Apply**, and each changed line tells assistive technology whether it was added or removed. Nothing is written until **Apply**. Files are shown side by side, before on the left and after on the right, so a new file shows on the right and a deleted one on the left, or inline, each removed line over the line that replaces it, numbered in both versions; a switch above the files chooses, and the choice, shared with Compare, is remembered. A set that only creates files, or only deletes them, uses one full-width column, with no switch.

- **Planning** (`POST /api/plans/:operation`) never writes. A new file gets its id when planned, so the other changes in the set can link to it. Each change carries the `rev` it was planned against.
- **Applying** (`POST /api/changes`) writes nothing if any file changed or was created since planning. The app then offers to review again. Otherwise it creates new files first, then changes files, and deletes last, so a failure part-way leaves an extra file, never a broken link, and the error lists what was already applied.
- A change is `{op: create, collection, id, title, yaml}`, `{op: update, …, rev, before, yaml}` or `{op: delete, …, rev, before}`; `before` and `title` are only for the review.
- Operations: `refresh-references` (`{page}`), `remove-references` (`{page}`), `extract-block` (`{page, section, entry, title?, placement?}`), `push-block` (`{block}`), `archive` (`{collection, id, archived?, variants?}`; `archived: false` unarchives, `variants: false` leaves the variants out, and the plan's `retiring` lists them either way), `replace-block` (`{block, with}`), `unlink-blocks` (`{page}`), `archive-many` (`{records: [{collection, id}]}`) and `delete` (`{collection, id}`), see below.
- A change to a file that is archived carries `archived: true`, and the review marks it.

### Making a block from a page entry

**Make block…**, in the ⋯ of a Build view entry that has something of its own, saves it as a new block and makes the entry use it. The page renders as before; only the new block's `title`, its name, is new. The page has to be saved first, since the block is made from the saved file.

- **An entry that overrides a variant** V (of base B) becomes, by default, another variant of B next to V. It takes V's own fields along with the entry's overrides (`fields` one by one, other keys whole), and the review lists the fields copied from V, which no longer follow V. **Under V** instead makes it a variant of V with only the overrides.
- **An entry that overrides a base block** becomes a variant of it, with the overrides.
- **A block written in the page** becomes a base block.
- The entry keeps its `remarks`, and only its own lines in the page change. A page with `references` gets them refreshed, so they hold a copy of the new block.
- The app suggests a name from the block and the page; the id comes from the name, as for any new block.
- An empty `content` or `type` in the entry (`content:`) shows the block's through, as when rendering, so the block's is the one copied.
- It is refused when the block the entry uses does not resolve from the database alone, e.g. because a base in its chain is missing and the page renders it from a reference copy: the copy would not come along.

### Retiring in bulk

**Tools › Retire** lists the active blocks that nothing active uses: no active page uses one, and each of its variants is archived or on the list too. Each row says what uses it now, archived files marked, or *nothing*. Choose some, or all with the box in the heading, and **Archive chosen…** archives them in one change set, after a review (operation `archive-many`); each is archived alone, so a block's variants go only when they are chosen too. **Browse the archive** sets the sidebar's filter to `is:archived`, for going through a big archive.

### Replacing a block

**Replace with…**, in a block's **Links ▾**, points what uses the block at another, the step before retiring it. It opens Compare with the saved block on the left, to stay there: neither **×** nor **Set as left** is offered, and the toolbar holds **Review…** and **Cancel** in place of **Swap sides** and **Clear**. The right side takes an active block of the same type, dragged from the sidebar, set with **Set as right**, or chosen from the list above it; anything else is refused with the reason, and the sidebar dims what cannot be chosen. Compare shows the two texts as usual, so a few candidates can be tried in turn. **Review…** shows every active page entry and variant that used the block pointing at the new one, and **Replace** applies just that: the block itself stays as it is. Cancel, applying, or opening any file or tool ends the replacing. Applying opens the old block again, with **Archive** and **Delete…** in the banner for what comes next, each with its own review where it needs one, and **Open the new block**. It is unavailable when nothing active uses the block.

- Only `use` changes: entries and variants keep their own overrides, and what they do not override now comes from the new block, so they may render differently. Pages with `references` get them refreshed.
- Archived pages and variants keep using the old block, so what they print stays the same.
- When the new block is built on the old one (a variant of it, say), the variants it is built on keep using the old block, since they would otherwise use themselves; the old block stays its base.
- Refused when the new block is the same block, is archived, or is of another type, when either does not resolve from the database alone, or when nothing active uses the block. Also refused when the only active files that use the block are the new block and what it is built on, since they keep using it and nothing would change; Compare refuses such a block when it is picked.

### Deleting

**Delete** is planned as a change set and shown for review, so the file's contents are seen before they go. A page, or a block nothing uses, is deleted alone, its remarks quoted. A block that pages or variants use is first pushed into them, as **Push into uses** does, so they render as before and no link is left broken; archived pages and variants among them are changed too, marked in the review.

- **A damaged database:** a used block that cannot be read, or does not resolve (a base in its chain is missing, say), cannot be pushed, so it is deleted alone, with a warning naming the files whose links break. A file that cannot be read but whose text links the block counts as using it, here and in **Tools › Retire**, and is named in the same way.

- **Trash:** with `general.trash` on in `config.yaml` (the default), a deleted file moves to `.icv-trash/` in the database, into a folder named after the time it was deleted (in UTC, with `-` for `:`), so a record deleted twice keeps both copies. Obsidian does not show folders whose name starts with a dot. With it off, files are deleted for good. The review says which.
- **Tools › Trash** lists the trashed files, newest first: **Restore** moves one back under its own id, as it was, metadata included, and is refused while a record of that id exists; **Delete for good** and **Empty trash** delete them, after a question. Restoring brings the file back, not the links that deleting rewrote: a block pushed into its pages when it was deleted comes back used by nothing.

### Pushing a block into what uses it

**Push into uses**, on a block that pages or variants use, is the way back: for a block used in few places, its fields move into each page entry and variant that uses it, which then use its base instead, and the block is deleted. Everything renders as before, title included.

- **Page entries** get the block's fields along with their own overrides, which still win (`fields` one by one, other keys whole), and keep their `remarks`. Only their own lines in the page change, and a page with `references` gets them refreshed.
- **Variants** keep what they wrote as written: the keys they gain go where their `use` was, and the `fields` they gain follow their own.
- **A block without a base**: its page entries become blocks written in the page, and its variants become base blocks.
- **Remarks** belong to the block and are deleted with it; the review quotes them. So do the fields copied, which no longer follow anything.
- An empty `content` or `type` in an entry or variant showed the block's, so the block's is filled in.
- A block nothing uses is refused: **Delete** removes it. So is a block that does not resolve from the database alone, as for **Make block**.

### Printing pages together (alpha)

**Tools › Print set (alpha)** prints several pages as one document, in the order given: a CV in two languages, say, or a letter before a CV. It is a stopgap until [PDF export](#pdf-export): the set is not a record, so the data model does not change.

- **The set:** pages are dragged in from the sidebar, dropped before the slot they land on, or added from the list below; **↑ ↓** reorder them and **×** takes one out. A page already in the set moves rather than coming twice. Each slot says how many sheets the page takes, laid out out of sight one page at a time when the tool opens. The set is kept in this browser (`localStorage`), and pages deleted since drop out of it.
- **Printing:** **Open in tab** and **Print…** open `/print-set?p=<page>&p=<page>` (see [API](#api)), which lays out each sheet of each page in a frame of its own, one after another: `/render/:page?pages&sheet=N`, which shows sheet N alone and reports the page's sheet count and size. So each page keeps its own theme, language, sizes and `@page` margins, and its page numbers start again. With `print`, the print dialog opens once every sheet is there. On screen, a line above the sheets says how many there are, and which pages could not be laid out (no report within 20 s) or have sheets of another size.
- **One paper size:** every sheet prints on the first page's size, which the set gives `@page`.
- **Safari** takes the paper size from the print dialog rather than `@page`, and prints within a ¼-inch margin of its own, whatever the paper's margins or *Scale to fit paper size* say: sheets print at about 94%, as Print pages… does there. A sheet as tall as the paper then runs onto the next one, so in Safari each frame is 7 mm shorter than its sheet, which cuts that much off the bottom margin (0.5 mm elsewhere). The tool and the printed set's screen say so; Chrome and Firefox print the sheets at their exact size.
- **Sandboxing:** `/print-set` is served sandboxed, as `/render` is, and its frames inherit the sandbox; only its own script runs, by nonce.
- **Cost:** each sheet is a layout of its own, so a page of N sheets is laid out N times.

### Modules

`app.html` holds the markup and the core: opening, editing and saving a file, the actions on it, and the tools. Everything else is a browser module with no build step:

- **Shared:** `ui.js` (DOM and server helpers), `state.js` (the one `state` object), `records.js` (wikilinks, record identity), `actions.js` (the action registry), `shortcuts.js` (an action's `keys`, such as `Mod+S` or `,`: ⌘ on a Mac, Ctrl elsewhere; a key is what it types, and where it is on the keyboard only when it types no plain letter, as in Cyrillic or with ⌥; punctuation also as input methods type it, full-width or ideographic, with or without Shift), `text-editor.js` (the editor for source text: the app reaches it only through what `mountTextEditor` returns, so it can change, say to highlight syntax). They import nothing of the app.
- **Features:** `preview.js`, `sidebar.js`, `panels.js`, `compare.js`, `cleanup.js`. A feature imports shared modules and, where it builds on one, a feature listed before it; it never imports one listed after it, so there are no cycles. What it needs from the core it is given once, through its `connect…(ctx)`, called in `app.html`.
- **Views:** `builder.js`, `writer.js`, `form.js` mount on a container with `mount…(container, ctx)`, and edit the editor's text through `ctx`. Their logic is in exported pure functions, tested in `test/`.
- **Actions:** an action is declared once, in a registry: `app.html`'s `fileActions` (what can be done to a file) or `sidebar.js`'s `listedFileActions` (opening, pinning, opening in a new tab and comparing a listed file). It has its label, title, `run`, `when` (whether it applies to a file) and `unavailable` (why it cannot run now: it shows disabled, the reason as its tooltip and its description for screen readers, `markUnavailable` in `ui.js`; its shortcut still takes the key but does nothing, and `announce` reads the reason out, as nothing else shows it: *This is the first bullet.*). The toolbar, its Links menu and the sidebar's menu each list theirs by id, so where an action shows is the choice of the place, and adding one to another place is one id.

### API

| Method and path | |
| --- | --- |
| `GET /api/definitions` | block types (with schemas, skeletons, roles and the `fields` the Fields view lays out), page types (with skeletons and the contract they define) and the legacy names they go by, themes (with their page type and the contract they follow), each with `builtIn` (whether it is the app's), collections |
| `GET /api/data/:collection` | list records: `id`, `rev`, `title`, `type`, `use`, `lang`, `fields` (a block's resolved through `use`), `uses` (the ids of the blocks it uses), `archived` (when, or null), `error` |
| `GET/PUT/DELETE /api/data/:collection/:id` | read; write `{yaml \| data, rev}`; delete `?rev=` |
| `POST /api/data/:collection` | create `{yaml \| data, idHint}` |
| `POST /api/preview` | `{page \| block, draft?: {collection, id, yaml}, variants?, focus?, adjust?}` → `{html, warnings, deps, variants?}`; `adjust` renders a page with those sizes in place of its `options.icv.adjust`, or `null` with its theme's, to try sizes without changing the draft; the draft may be any record the preview reads, and `deps` lists them as `collection/id` (`collection/*` for a whole collection); `warnings` start with notes on archived blocks an active record renders from; `focus` marks that block among the variants; in a page's preview each entry's element carries `data-entry="section:entry"`, its place in the page's `sections` counted from 0 in the written order (sorted sections render in another), raw Markdown and error boxes included; pages rendered by `/render` and the CLI have no such marker |
| `POST /api/data/:collection/:id/duplicate` | copy a record under a new id; `{title?}` |
| `POST /api/plans/:operation` | plan a change set without writing: `{title, changes, warnings}` |
| `POST /api/changes` | apply `{changes}`, as planned → `{applied}`; 409 if a file changed since |
| `GET /api/doctor` | all issues |
| `GET /api/themes/:theme/sample` | `{page: {id, title}, html, warnings}`: a page laid out by the theme at its own sizes, for the Themes tool: the first active page, by id, that uses it, else the first of its page type; `page` and `html` null when there is none |
| `GET /api/retire` | `{candidates}`: the Retire tool's list, each `{id, title, type, users}` |
| `GET /api/trash` | `{enabled, items}`: whether the trash is on, and each trashed file as `{key, collection, id, title, deleted}`, newest first |
| `POST /api/trash` | `{restore: key}` moves one back (409 if its id is taken); `{purge: [keys]}` or `{purge: "all"}` deletes for good |
| `GET /api/events` | server-sent events when records or definitions change; a block's event names the block it uses as `base` |
| `GET /render/:page` | the page as an HTML document; `?pages` lays it out with Paged.js, and `&print` then opens the print dialog; in a frame, `&sheet=N` shows sheet N alone, edge to edge, and tells the page around it `{sheet, sheets, width, height}` (the sheet count, and the sheet's size in mm) |
| `GET /print-set?p=<page>&p=<page>` | the pages printed together, in that order: one frame for each sheet of each, laid out one after another and sized from what it reports, at the first page's paper size; sandboxed as `/render` is. `&print` opens the print dialog once every sheet is there; in a frame, it tells the page around it `{printSet: {sheets, members}}`. In Safari each frame is 7 mm shorter than its sheet, since Safari prints within a margin of its own, and a note says so |
| `GET /builder.js`, `GET /context-menu.js`, `GET /writer.js`, `GET /form.js`, `GET /field-schema.js`, `GET /content-markdown.js`, `GET /top-level-key.js`, `GET /line-diff.js`, `GET /review.js`, `GET /section-lines.js`, `GET /paged-preview.js`, `GET /print-set.js`, `GET /print-set-page.js`, `GET /print-set-tool.js`, `GET /preview-overlay.js`, `GET /preview-frame.js`, `GET /record-filter.js`, `GET /vendor/js-yaml.mjs`, `GET /vendor/paged.polyfill.js` | scripts the app loads |

## Options

A page's `options` say how it renders. The keys the app reads go under `options.icv`, which the page type checks (a CV takes `theme`, `adjust`, `sort` and `compact` for the page, and `sort`, `compact` and `class` for a section); every other key is the theme's, for its layout and templates. `icv` is the app's space inside a document, as in `.icv.md`; names starting with `_` are the app's own definitions.

```yaml
options:
  icv: { theme: modern, compact: true, sort: -EndDate }
  accent: red                                   # the theme's
sections:
  - title: PROFILE
    options: { icv: { sort: false } }           # written order; compact from the page
  - title: EXPERIENCE                            # compact and -EndDate from the page
  - title: SKILLS
    options: { icv: { compact: false, class: two-col } }
```

An option is looked up in its own scope first, then in its parent's (`src/app/lib/options.js`):

```
section → page → the theme's defaults → the page type's defaults
```

- **A hit is a key that is present**, even `false` or empty (`compact:`); only an absent key is looked up in the parent scope, as overrides in `use` do (`EndDate:` overrides a value to empty). An empty `theme` is the default theme.
- **By whole key:** keys under `icv` are looked up one by one, as the theme's are; a value found replaces the parent's, and lists and mappings (`sort`) are not merged.
- **Passed down, unless local:** a page's options reach its sections, except the keys its definitions mark local, in `localOptions`: the page type's, for keys under `icv` (a CV's `class`), and the theme's, for its own. A key set where it means nothing (`theme` in a section) is reported by the page type's schema.
- **Defaults** are `options` in the page type's `type.yml` (a CV's: `sort: date`) and in the theme's `theme.yml`, and apply in every scope. A theme cannot choose the theme.
- **Templates get the options in effect:** the layout the page's, and block templates their section's, as one mapping with its `icv`.

### Adjusting sizes

`options.icv.adjust` overrides the theme's sizes for one page, for example to fit it on fewer pages:

```yaml
options:
  icv:
    theme: default
    adjust:
      fitPages: 1           # the number of pages Shrink to N pages aims for
      fontSize: 9.5pt
      lineHeight: 1.2
      margin: 11mm 13mm 10mm  # as CSS margin: one to four lengths
      sectionGap: 3.5mm
      blockGap: 1.8mm
```

- **Any page type:** it is checked for every page, as part of the theme contract's base part ([themes.md](themes.md#the-contract)); a page type whose schema allows no other keys under `icv` lists it. Sections do not take it, and neither a page type nor a theme can set it by default: a theme's sizes are in its style, and Shrink to N pages starts from them.
- **Plain values only:** lengths are a number and a unit (`mm`, `cm`, `in`, `pt`, `pc`, `px`, `em`, `rem`), and `lineHeight` is a number. A value that is not is reported and left out.
- **After the theme's style:** each value sets one of the theme's `--icv-*` properties, and `margin` also sets `@page`, so the margin works with any theme; the others need a theme that follows the contract, and a warning says so when it does not. Remove `adjust` to return to the theme's sizes.

**Shrink to N pages** works these sizes out for you, from the **▾** beside **Pages** in the preview's bar, for the open page in Pages mode: that is where the pages are laid out as printed. Its menu says how many pages the page takes (`2 pages`, `1 page, shrunk to fit`, `1 page, own sizes`), and offers to shrink it to each number of pages fewer. The bar itself says so only when the page needs a look: `2 pages, over 1` once it has grown past its `fitPages`, and how far shrinking has got while it works. Shrinking starts from the theme's sizes every time and makes the gaps smaller first, then the margins, the line height, and the font size last, as little as it takes; it never goes below 9pt text, a line height of 1.15, 10mm margins and half the theme's gaps. Each try is laid out by Paged.js in a frame of its own, out of sight, from the page's unsaved text, which is left alone until the sizes are found: they go in it as `options.icv.adjust`, with `fitPages`, as if typed, so you can look at them, tune them, save them, or take them out with **Reset to the theme's sizes**. A page that changes while it is being shrunk keeps its sizes.

Shrinking again starts from the theme's sizes too, so it never shrinks twice over: after the content changes, **Recalculate** works them out again for `fitPages`, shrinking a page that grew further or loosening one that got shorter. A page that fits at the theme's sizes loses its own; one that does not fit even at the smallest sizes is left as it is, and the banner offers **Use the smallest sizes**, to tune by hand or shorten the page from.

## Planned

The next steps, decided but not built yet.

### Converting block types

The [built-in block types](built-in-types.md) are there; moving blocks onto them (the example database's, or yours) needs a **Convert block type** action: from one type to another with a map of fields, rewriting blocks, page overrides, `settings.references.exclude` and sort rules as one change set for review. The v1 migrator could then target them too.

### Documents

A block type whose record body is its content, rendered as Markdown (`_document`), to attach a whole document to a CV; with a section option to start it on a new page. A record's body is reserved for this kind of use.

### PDF export

PDFs written by the app rather than the browser's print dialog, in place of [printing pages together](#printing-pages-together-alpha). It comes as `render <page> --pdf` in the CLI, then as a route and an **Export PDF** button.


## Not done yet

- **Page types of your own:** a database can define them, but the app's views (the builder, the Write and Fields views) are made for a CV's `sections`.
- **Indexes:** none. Everything is held in memory, which is plenty for a CV-sized database.
