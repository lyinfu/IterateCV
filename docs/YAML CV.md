# YAML CV Format

A YAML CV holds the same data as a Markdown backlink CV (e.g. `RSMEN1 Default.md`), but spells out what each block contains. It is still a `.md` note: the YAML is the note body, so Obsidian indexes the `[[...]]` links in it as usual (backlinks, Dataview `file.outlinks`).

See [`YMLEN1.md`](<../src/IterateCV/700 Applications/YMLEN1.md>) for an example.

## Structure

```yaml
type: cv
sections:
  - title: "EXPERIENCE"          # optional; empty or missing renders no header
    options:                     # optional; rendering settings, passed to the formatters
      appendNewline: false
      sort: false                # optional; see Sorting
    blocks:
      - use: "[[EMPEN1 Speedwagon 1]]"
      - type: "EMPEN"
        meta:
          FormalName: "Another company"
          StartDate: 2026-01-01
        content:
          - "A good result"
      - raw: "Some **Markdown**"
```

A note is a YAML CV when the first non-empty line of its body is `type: cv`. Any YAML quoting works, e.g. `type: "cv"` or `"type": 'cv'`. The note may start with a frontmatter block before that.

`sections` is required. Other top-level keys are ignored, so the CV can carry your own notes or metadata. Unknown keys inside `settings`, a block or a `references` entry are skipped with a warning, since they are usually typos.

### CV in frontmatter

The CV can live in the frontmatter instead: if the body does not start with `type: cv` but the frontmatter has `type: cv`, the CV (`sections`, `settings`, `references`) is read from the frontmatter. The body is left alone and can hold anything, e.g. a `dataviewjs` block that renders the CV itself.

```yaml
---
type: cv
tags: [cv]            # other properties are ignored
sections:
  - title: "EXPERIENCE"
    blocks:
      - use: "[[EMPEN1 Speedwagon 1]]"
---
```

Obsidian's Properties view does not handle nested values well, and editing them there may rewrite or reformat them. Edit a frontmatter CV in source mode. Refreshing references writes `references` into the frontmatter.

### Sorting

Sorting happens when rendering, and works the same for YAML and Markdown CVs. Blocks in a section are sorted with the template's default sorter, `date` (newest `StartDate` or `EventDate` first), unless the section's `options.sort` says otherwise:

| `options.sort` | Blocks are rendered |
| --- | --- |
| missing or `true` | sorted by the template's default sorter |
| `false` | in the order they are written |
| a name, e.g. `oldest` | sorted by that sorter, which the template must register |

In a Markdown CV, set it in the section's options field, e.g. `(0x357525.options:: {"sort": false})`.

A template adds sorters with `registerSorter(name, fn)`, where `fn` takes the section's data blocks and returns them in a new order, and changes its default with `static DEFAULT_SORTER`. For full control, override `sortBlocks(blocks, section)`.

## Blocks

Each block is one of:

| Keys | Meaning |
| --- | --- |
| `use` | Pull the block from a Markdown element, e.g. `"[[PRFEN1]]"`. Its type comes from the file name. |
| `use` + `meta` | `meta` fields override the element's fields one by one; fields not listed are kept. A field set to nothing (e.g. `EndDate:`) overrides it to empty. |
| `use` + `content` | `content` replaces the element's content as a whole. |
| `use` + `type` | `type` must match the element's type; useful as a check only. |
| `type` (+ `meta`, `content`) | A block written fully in YAML. `type` is a block type the template knows, e.g. `EMPEN`. |
| `raw` | Markdown rendered as is. Cannot be combined with other keys. |

Wikilinks must be quoted, since `[` starts a list in YAML.

### Elements that use another element

An element note can itself `use` another element, so variants of an experience don't repeat its fields. Set `use` in the note's frontmatter, e.g. in `EMPEN1 Speedwagon 3.md`:

```md
---
use: "[[EMPEN1 Speedwagon]]"
EndDate:
---

Position:: Hamon Instructor

- Trained a new generation of Hamon users
```

- Fields override the base's one by one. A field set to nothing (`EndDate:`) overrides it to empty.
- List items replace the base's content as a whole. A note without any visible list item keeps the base's content.
- The types in both file names must match, e.g. `EMPEN`.
- The base can `use` another element in turn. A circle is an error.

An element note can also be written in the v2 block format, with everything in frontmatter:

```md
---
type: EMPEN
use: "[[EMPEN1 Speedwagon]]"
fields:
  Position: Hamon Instructor
content:
  - "Trained a new generation of Hamon users"
---
```

- A note is read this way when its frontmatter has a `fields` mapping or a `content` list, or when it is named `<id>.icv.md`. The note body and other keys (`title`, `lang`, `remarks`, `metadata`) are then ignored.
- Notes from before v2's format 2 are read too: `meta` in place of `fields`, and names ending in `.yml.md`.
- `type` is optional when the file name gives it (`EMPEN5 ...`) or, for `<id>.icv.md` notes, when the base has one. It must be a type the template knows: v2 types such as `employment` are not translated to `EMPEN`.
- `content: []` overrides the base's content to empty.
- Both formats can `use` each other.

This works for Markdown CVs too. Overrides in a YAML CV's `sections` apply on top of the result. Ported blocks and `references` hold the result, without the element's own `use`; when a base changes, references of the elements built on it are reported as out of date.

The Dataview previews (`preview/`) and `rawStrategy` read each note as written, so they don't show what it takes from its base.

## Meta

`meta` holds the same fields as an element's frontmatter and inline fields. As with Dataview, values that look like dates (`2026-01-01`, `2026-01`) become dates, and a value that is a single wikilink becomes a link.

## Content

A list where each item is either text, or a heading with its list of texts:

```yaml
content:
  - "A statement without a heading"
  - Core Modules:
      - "Breathing Fundamentals"
      - "Offensive Ripple Tactics"
```

This matches the list items of a Markdown element and the heading they sit under. Headings starting with `-` are hidden, as in Markdown elements.

Quote every text item. Unquoted, an item containing `: ` is read as a heading, and one starting with `*` (e.g. `**Skill**: ...`) is a YAML error.

## Rendering

Point a layout at the YAML CV; the template detects the format:

```yaml
RenderFile: "[[YMLEN1]]"
```

See `XPTEN2 YAML Layout.md`.

## Porting a Markdown CV

`CNVEN1 Port to YAML.md` previews a Markdown CV as YAML and saves it with a button:

```yaml
SourceFile: "[[RSMEN1 Default]]"
TargetFile: "700 Applications/YMLEN2 Ported.md"
Expand: false       # true writes every block as `type`/`meta`/`content` instead of `use`
References: false   # true keeps `use` and adds a `references` copy of each element (ignored when expanding)
HiddenMeta:         # fields to leave out of the ported file
  - Mobile          # in every block type
  - PRFEN.Email     # in PRFEN blocks only
HiddenTypes:        # block types whose data stays out of the ported file
  - PRFEN
```

Blocks are written in the order they are linked, with the section options as they are; sorting is left to the template, as for the original. The ported CV renders the same as the original.

Both lists are recorded under `settings`, so refreshing references follows them. A ported file is laid out as `type: cv`, then `sections`, then `settings`, then `references` at the end:

```yaml
type: cv
sections:
  ...
settings:
  hiddenMeta:
    - Mobile
    - PRFEN.Email
  hiddenTypes:
    - PRFEN
references:
  ...
```

### Hidden Meta Fields

`HiddenMeta` leaves private or unnecessary fields out of expanded blocks and `references`. It is recorded as `settings.hiddenMeta`.

- Refreshing references keeps leaving these fields out.
- The out-of-date check ignores them, so a reference is not flagged for missing a hidden field.
- It only controls what is written to the file. A `use` block rendered in Obsidian still shows the field from its note; an expanded block no longer has it to show. Hide a field when rendering by overriding it in `sections` instead, e.g. `Mobile:` with no value.
- Fields you write yourself in `sections` are never removed.

### Hidden Block Types

`HiddenTypes` keeps the data of whole block types out of the ported file. A block of a hidden type stays in `sections` as a `use` link, even when expanding, and gets no copy in `references`. It is recorded as `settings.hiddenTypes`.

- Refreshing references removes copies of hidden types and does not add them back.
- Like hidden fields, this only controls what is written to the file. In Obsidian, the block still renders from its note; elsewhere, it needs that note.
- To leave a block out of the CV, remove it from `sections`.

## References

A YAML CV may end with `references`: a copy of each element it uses, as the element is in its note (with its own `use` followed), without the section overrides.

```yaml
type: cv
sections:
  - blocks:
      - use: "[[PRFEN1]]"
        meta:
          LinkedIn: "linkedin.com/in/jojo"   # overrides go in sections
references:
  "[[PRFEN1]]":
    type: PRFEN
    meta:
      FormalName: Joseph Joestar
      LinkedIn: https://linkedin.com/404
```

This keeps the CV's structure (`use`) while the whole CV's data is tracked in one file. External tools should edit `sections` only.

- Keys are wikilinks, so Obsidian updates them when an element is renamed.
- Each entry is one block with `type`, `meta` and `content`; `use` and `raw` are not allowed.
- In Obsidian, the linked note wins. The loader warns when a reference is out of date with its note, or not used by any section.
- When a linked note cannot be found, its reference is used instead, with a warning.
- Overrides in `sections` apply on top either way.

### Refreshing references

`CNVEN2 Refresh References.md` rebuilds `references` from the current notes and saves it with a button. Only the `references` block is rewritten; `sections`, `settings`, comments and frontmatter stay as written. When the file has no `references` yet, they are added at the end. For a frontmatter CV, all of this happens inside the frontmatter and the body is not touched.

```yaml
TargetFile: "[[YMLEN2 Ported]]"
```

- Every element a section uses gets an up-to-date copy; missing ones are added.
- References no section uses are removed.
- When a note cannot be found, its old copy is kept, with a warning.
