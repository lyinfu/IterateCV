# YAML CV Format

A YAML CV holds the same data as a Markdown backlink CV (e.g. `RSMEN1 Default.md`), but spells out what each block contains. It is still a `.md` note: the YAML is the note body, so Obsidian indexes the `[[...]]` links in it as usual (backlinks, Dataview `file.outlinks`).

See [`YMLEN1.md`](<../src/IterateCV/700 Applications/YMLEN1.md>) for an example.

## Structure

```yaml
sections:
  - title: "EXPERIENCE"          # optional; empty or missing renders no header
    options:                     # optional; passed to the formatters
      appendNewline: false
      sort: true                 # optional; sort blocks by StartDate/EventDate, newest first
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

The note may start with a frontmatter block. The body must start with the `sections` key, which is how a YAML CV is told apart from a Markdown one.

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
Expand: false   # true writes every block as `type`/`meta`/`content` instead of `use`
```

Blocks are written in the order they render, since Markdown sections sort them by date. The ported CV renders the same as the original.
