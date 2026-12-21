# IterateCV

CVs built from a directory of YAML records. Each block type has its own JSON Schema and Nunjucks template, each theme is a layout (Nunjucks) plus a style (CSS), and a local web app manages it all. Records stay plain files, so they can be read and edited in Obsidian, a text editor or by an AI.

The concepts are the same as in v1: **blocks** (an experience, a skill, …) are arranged in **sections** of a **page**. Pages have a type; a `cv` page is one CV.

Coming from v1, the Obsidian vault? See [Migrating from v1](#migrating-from-v1). The v1 docs are in [`docs/v1`](<docs/v1/README.md>) and the v1 vault is in [`legacy/v1/IterateCV`](<legacy/v1/IterateCV>).

## Running

Requires Node 20.11 or later (tested on 22).

```sh
npm install
npm start                        # http://localhost:4317/
npm test
npm run doctor                   # check the whole database
node src/app/cli.js render default-en-3fr8ws -o cv.html
node src/app/cli.js port default-en-3fr8ws -o standalone.yml.md
```

To export a PDF, open a page with **Open / print** and print it from the browser. The theme's style sets the paper size and margins with `@page`.

## Layout

```text
.
├── config.yaml           dataDir, host, port, defaultTheme, defaultLang
├── src/app/
│   ├── app.html          the management UI
│   ├── builder.js        the page builder, loaded by app.html
│   ├── cli.js            serve | doctor | render | port | migrate
│   └── lib/              the server and the database code
├── test/                 the test suites (npm test)
├── docs/                 documentation; v1's is in docs/v1
├── legacy/v1/IterateCV/  the v1 Obsidian vault, kept for reference and the migrator's tests
└── example/db/           the database (an example one; point dataDir elsewhere for your own)
    ├── db.yaml           database format version, for migrations
    ├── blob/             raw assets, served at /blob/...
    ├── data/
    │   ├── blocks/       <id>.yml.md, one record per file
    │   └── pages/        <id>.yml.md; what kind of page each is, is its `type`
    └── meta/
        ├── types/<type>/ template.njk, schema.json, type.yml
        ├── themes/<theme>/ theme.yml, naming a layout and a style
        ├── schemas/      shared JSON Schemas, referenced by $id (e.g. "common#/$defs/date")
        ├── locale.yml    per-language labels for templates ("Present", date format, …)
        └── macros.njk    shared template macros
```

`example/db/` can also be opened as an Obsidian vault.

## Records

A record is a `.yml.md` file. Its data is the frontmatter. The body is kept but not interpreted; new records get a short Obsidian comment there.

```markdown
---
type: employment
lang: en
meta:
  FormalName: Speedwagon Anti-Vampire Programme
  StartDate: 1938-03-01
---
%% Managed by IterateCV: edit the properties above. %%
```

- **Flat collections:** a collection is one directory of records. What kind of record a file holds (a CV, a type of block) is in its data, never in where it is stored.
- **Ids:** an id is its file name without `.yml.md`. New ids are a slug of the title plus a random suffix: `speedwagon-7q2k9d`, `核心技能-7q2k9d`. Slugs keep letters and digits in any script, normalised to NFC and cut to at most 60 bytes. A title with no letters or digits (or no title) gives an id after the record's type, inherited through `use` for variants: `employment-7q2k9d`, `cv-3fr8ws`. Random suffixes don't collide across synced devices, and creating a record never overwrites an existing file. Don't rename files; change `title` instead.
- **Links:** records link with `"[[id.yml]]"`. Obsidian strips only `.md` from note names, so the note for `foo.yml.md` is `foo.yml`, and `[[foo.yml]]` is the link Obsidian resolves and shows as a backlink. `[[foo]]` and `[[foo.yml.md]]` are accepted too. Quote links, because `[` starts a list in YAML.
- **Dates** are plain strings (`1938-03-01`, `1938-03`, `1938`). YAML timestamps are not parsed, so a schema can check them and they are written back unchanged.
- **Saving:** every write goes through a temporary file and a rename, and must quote the `rev` it read. If the file changed in the meantime (in Obsidian, say), the save is refused and the app offers to load the other version or overwrite it.
- **Remarks, not comments:** records may be written by programs, which don't keep YAML comments. Notes go in `remarks` instead, which blocks, pages, sections and section entries all accept. Remarks are never rendered, inherited through `use`, or copied into `references`. The app shows them next to the editor.

## Blocks

```yaml
type: employment          # a directory in meta/types
lang: en
title: Speedwagon         # optional: a label for lists; not rendered by the example templates
remarks: ...              # optional: your notes about this block
meta:                     # fields; what is allowed is up to the type's schema
  FormalName: ...
content:                  # items, or {Heading: [items]}; headings starting with "-" are hidden
  - "An item, in **Markdown**"
  - Core Modules:
      - "Breathing Fundamentals"
```

### Variants: `use`

Keep one base block for an experience, and make variants that `use` it:

```yaml
# speedwagon-hamon-focus-7bqd3n.yml.md
title: Speedwagon (Hamon focus)
use: "[[speedwagon-anti-vampire-programme-2hx8c5.yml]]"
content:
  - "Identified a hidden Pillar Man threat, ..."
```

- `meta` fields override the base's one by one. A field set to nothing (`EndDate:`) overrides it to empty.
- `content` replaces the base's content as a whole.
- `type` is inherited. If both blocks set it, the types must match.
- Other keys (`lang`, `title`, …) override the base's. `remarks` belong to the record they are written in and are not inherited.
- A variant can itself be a base. A cycle is an error.

In the app, **New variant** creates one, and the sidebar lists variants under their base.

## Pages

A page has a `type`, which says what the page is and how it is rendered. Only `cv` exists so far; a page of another type is listed but cannot be rendered yet. A CV page has these top-level keys, and the doctor reports any other:

| Key | |
| --- | --- |
| `type` | `cv` |
| `title` | a human-readable name |
| `lang` | language code (`en`, `zh`, …), for labels, month names and `<html lang>`; defaults to `defaultLang` in `config.yaml` |
| `remarks` | your notes |
| `sections` | the content, below |
| `references` | copies that make the page standalone, below |
| `options` | parameters for the page: `theme` for the app, anything else for templates |
| `settings` | how the app treats the page, not page content: `hiddenMeta`, `hiddenTypes` |

```yaml
type: cv
title: Joseph Joestar — Default (EN)
remarks: The everyday CV.
lang: en                  # picks labels and month names
options:
  theme: default
sections:
  - title: EXPERIENCE     # optional
    remarks: ...
    options:
      sort: date          # default; or oldest, false (as written), or a rule, see Sorting
      compact: true       # adds cv-section--compact
      class: my-class     # extra class for the theme
    blocks:
      - use: "[[speedwagon-hamon-focus-7bqd3n.yml]]"
        meta:             # overrides for this page only, same rules as variants
          Location:
      - type: employment  # a block written in the page
        meta: { FormalName: Another Company, StartDate: 2026-01-01 }
      - raw: "Markdown, rendered as is"
settings:
  hiddenMeta: [Mobile, profile.Address]
references:
  "[[speedwagon-hamon-focus-7bqd3n.yml]]": { type: employment, meta: ..., content: ... }
```

Block templates get the page's options merged with the section's as `options`, so a template can be switched per page or per section with parameters of your own.

### Sorting

A section's blocks are sorted by its `options.sort`:

```yaml
sort: date                    # the default (also true): newest first by StartDate, or EventDate when there is no StartDate
sort: oldest                  # oldest first
sort: false                   # as written (also none)
sort: -EndDate                # by a meta field; "-" is descending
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
- **Builder:** the Order menu shows a rule as "By …". It keeps the rule until you pick another order.

A rule is part of the page, so a standalone copy sorts the same way in any database.

### Standalone pages: `references`

A page usually only references blocks, but it can also carry a copy of each block it uses, resolved through every `use`. A page with copies renders on its own: a block missing from the database falls back to the copy, with a warning. When the database has the block, the database wins, and a copy that differs from it is flagged as out of date. Copies that no section uses are flagged by the doctor.

- `settings.hiddenMeta` leaves fields out of the copies. An entry is either a field name, hidden in every type, or `type.field`. `settings.hiddenTypes` leaves out copies of whole types. As in v1, these only control what is written into `references`: in the database, the page still renders those fields. To hide a field when rendering, override it with an empty value in `sections`. Hidden fields don't count when checking whether a copy is out of date.
- **Refresh references** rewrites only the `references` key; everything else in the file stays as written.
- **Standalone copy**, or `node src/app/cli.js port <page>`, saves a new page with the copies.

## Types

A type is a directory in `meta/types/`:

- **`template.njk`** renders one block. It gets:
  - `block`: the resolved block, with `meta`, `content`, `id`, and `groups` (content grouped by heading, hidden headings removed)
  - `labels`: `meta/locale.yml` merged with the type's own labels, for the page's language. A label missing in that language comes from the app's `defaultLang`, then from English.
  - `page`, `section`, `lang` and `theme`
- **`schema.json`** (optional) is a JSON Schema (2020-12) for the resolved block. A schema violation is a warning: the block still renders.
- **`type.yml`** (optional) holds `name`, `description`, `labels` per language, and `skeleton`, the starting data for new blocks in the app.

Filters: `md` (Markdown), `mdi` (inline Markdown), `date(format, fallback)` (`yyyy`, `MMMM`, `MMM`, `MM`, `M`, `dd`, `d`; month names follow the page language), `groups`, `compact`, `quoteComma`. Autoescaping is on; data goes through `md` or `mdi` to allow Markdown and HTML.

Templates emit semantic HTML with stable class names (`cv-entry__title`, `cv-content`, …). A theme can replace a type's template with its own (see below).

## Themes

A theme has two parts: a **layout**, the Nunjucks template that produces the page's HTML, and a **style**, its CSS. `theme.yml` names both:

```yaml
name: Modern
description: ...
layout: ../default/layout.njk     # paths are relative to the theme's directory
style: style.css
templates:                        # optional: this theme's own HTML for some block types
  employment: templates/employment.njk
```

- The **layout** gets `page`, `options`, `lang`, `theme`, `sections` (each with `title`, `options`, `classes`, and its blocks already rendered to `html`), `baseCss` and `style`.
- The **style** is inlined into the page, so a rendered page is a single file.
- **Paths** can point anywhere inside the database, so themes can share a layout or a stylesheet, or take one from `blob/`.
- **`templates`** replaces a type's own template when this theme is used. The example `modern` theme reuses the default layout, has its own style, and shows employment locations with its own template.

## Problems never stop a render

Unknown types, broken links, cycles, schema violations and template errors become warnings. The broken block shows as a red box, in print as well, so a bad CV is never exported silently. The app shows warnings next to the editor, and **Doctor** (or `node src/app/cli.js doctor`) checks every record.

## The app

- **Pages open in a Builder view or a Text view**, with a switch above the editor; the choice is remembered. In the builder you can:
  - add a section (**+ Section**) and edit its heading in place;
  - drag blocks from the list on the left into a section;
  - drag the ⋮⋮ handles to reorder blocks, within or across sections, and to reorder sections;
  - set a section's order: newest first (the default), oldest first, or as arranged. Sections sort by date by default, so a new arrangement only shows in the CV once the section is set to "As arranged"; the builder says so when you reorder a sorted section;
  - remove a block from the page (the block itself is kept) or a whole section, and **Undo**.

  Other fields, overrides and remarks are edited as text: each section and block has a **Text** button that switches to the text view at its line. Builder changes rewrite the page's YAML in the server's format and are unsaved until you **Save**, like typing; just switching views changes nothing. If the YAML cannot be read, the builder says so and points to the text view. A block dropped on the text view inserts its link.
- The editor previews unsaved changes live: editing a block updates the preview of that block, and editing a page updates the whole CV.
- Double-click a block in the preview to open it.
- **Duplicate** saves a copy of the open block or page under a new id. Only `title` changes, to "… (copy)", or is added at the top if there was none. Everything else is copied as written, including the body. It copies the saved file, not unsaved edits. Blocks that `use` the original, and pages that reference it, keep pointing at the original.
- The app follows changes made outside it, in Obsidian or a text editor: the lists and preview update, and an open record reloads unless it has unsaved edits.
- The server listens on 127.0.0.1 only, accepts only `localhost` Host headers, and takes writes as JSON only, so web pages can't drive it.

### API

| Method and path | |
| --- | --- |
| `GET /api/meta` | types (with schemas and skeletons), themes, collections |
| `GET /api/data/:collection` | list records |
| `GET/PUT/DELETE /api/data/:collection/:id` | read; write `{yaml \| data, rev}`; delete `?rev=` |
| `POST /api/data/:collection` | create `{yaml \| data, idHint}` |
| `POST /api/preview` | `{page \| block, draft?: {collection, id, yaml}}` → `{html, warnings}` |
| `POST /api/data/:collection/:id/duplicate` | copy a record under a new id; `{title?}` |
| `POST /api/data/pages/:id/port` | `{mode: "refresh", rev}` or `{mode: "copy"}` |
| `GET /api/doctor` | all issues |
| `GET /api/events` | server-sent events when records or meta change |
| `GET /render/:page` | the page as an HTML document |
| `GET /builder.js`, `GET /vendor/js-yaml.mjs` | scripts the app loads |

## Migrating from v1

```sh
node src/app/cli.js migrate path/to/vault --dry-run          # see what would happen
node src/app/cli.js migrate path/to/vault --to path/to/db    # do it
```

The vault is only read. `--to` gets a new database with the app's block types and themes, or an existing one. Nothing in it is overwritten: if any id is already taken, nothing is written. The result is checked with the doctor, and `migration-report.md` in the database lists what became what, what was left out and why, and every warning.

- **Blocks**: the notes in `600 Elements` (`--blocks`) whose name starts with a type code, e.g. `EMPEN1 Speedwagon 1`. Fields come from the frontmatter and inline fields (`Key:: value`, `# Key:: value`, `(key:: value)`), and `content` from the list items, under their headings; hidden `-` headings are kept. The type code gives the type and language: `EMPEN` is `employment` in `en`.
- **Variants**: a note whose name extends another's (`EMPEN1 Speedwagon 1` and `EMPEN1 Speedwagon`) becomes a block that `use`s it. It keeps only the fields that differ, and empties the ones it lacks, so it renders as before.
- **CVs**: the notes in `700 Applications` (`--pages`). Markdown CVs become sections from their headings and links; `0x...` headings take their title and options from the note's fields. YAML CVs keep their structure, with links and type codes updated and `references` rebuilt. `appendNewline: false` becomes `compact: true`.
- **Language**: from the template (`en1`, `zh1`) of the layout note that renders the CV, else from most of its blocks.
- **Attachments**: a field that embeds a file (`Avatar:: ![[me.png]]`) gets a copy in `blob/` and points to it.
- **Ids** are the note names as slugs: `EMPEN1 Speedwagon 1` becomes `empen1-speedwagon-1`. With `--keep-names`, see below, they are the note names as they are.
- **Left out**: layouts, converter notes, overview notes, and notes without headings followed by links, as v1 rendered no CV from them. Also notes whose frontmatter or YAML cannot be read, and a note with the same name as another (links cannot tell them apart). Layout settings such as `NewlineHeight` and the lapisCV views are now the theme's job.
- **Your own types**: v1 type codes without a v2 equivalent are kept as the type name and listed in the report. Map them with `--types types.yml` (`PRJEN: {type: project, lang: en}`) and add `meta/types/<type>/`.

Options:

- `--all`: also migrate the block and CV notes that would be left out, with a warning for each, since fixing or deleting them afterwards is easier than migrating them by hand. A block note without a type code gets no `type` (the doctor points at it) and its note name as `title`. Frontmatter or YAML that cannot be read is kept as text in `remarks`. An old CV without headings (like `RSMHB1`) whose links to blocks are divided by `---` gets one section without a title for each run of links. A CV with neither gets `sections: []`. A note with the same name as another is migrated as a block of its own, which CVs do not link to. Layouts and converter notes are still left out: they are code, not content.
- `--strip-codes`: where a note name becomes a `title` (variants, CVs, blocks without a type), the type code and the space after it are dropped: `EMPEN1 Speedwagon 1` is titled `Speedwagon 1`. A name that is only a code, like `PRFEN1`, stays as it is.
- `--keep-names`: ids are the note names as they are, so `EMPEN1 Speedwagon 1.md` becomes `EMPEN1 Speedwagon 1.yml.md`, linked as `[[EMPEN1 Speedwagon 1.yml]]`. Links from your other notes are fixed by adding `.yml`, and the files can be renamed later. Ids are unique per collection, ignoring case. A name that is taken gets a number (`EMPEN1 Acme 2`), and a name that cannot be an id (one with `#`, `|`, `^`, `[` or `]`, or too long for a file name) gets a slug. Both cases come with a warning.

The migrator lives in `lib/migrate/` and can be removed once v1 is no longer supported.

## Not done yet

- **Page types other than `cv`:** pages carry a `type`, but only `cv` has a renderer.
- **Indexes:** none. Everything is held in memory, which is plenty for a CV-sized database.
- **Obsidian behaviour, still to verify:** whether Obsidian counts links inside nested frontmatter (`sections[].blocks[].use`) as backlinks, and whether its Properties editor keeps comments and quoting in nested YAML. Editing records in Obsidian's source mode is safe either way.
