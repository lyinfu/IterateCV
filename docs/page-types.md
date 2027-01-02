# Page types

A page's `type` names its **page type**: what the page holds, checked when it is rendered and by **Doctor**. A page type is a directory in `definitions/pages/`, named after the type, next to block types (see [block-types.md](block-types.md)); a theme lays out pages of one type (see [themes.md](themes.md)). The app's own is `_cv`, in `src/app/definitions/pages/_cv/`.


## `type.yml` (required)

```yaml
name: CV
description: A CV, as sections of blocks.
# The data a new page of this type starts with, in the app, under its title, language and theme
skeleton:
  sections:
    - title: EXPERIENCE
      blocks: []
# Defaults, for every page and section that does not set them
options:
  icv:
    sort: date
# Options under icv that a page or section keeps to itself
localOptions: [class]
# The theme contract it defines: 1 is the base part, the sizes a page can adjust
contract: 1
```

`options` and `localOptions` take part in looking options up, see [Options](tech-specs.md#options). `contract` is the version of the [contract](themes.md#the-contract) its themes can follow, `0` (none) when left out; the app knows version 1.

## `schema.json` (optional)

A JSON Schema (2020-12) for the keys a page of this type adds to the ones every page has (see [tech-specs.md](tech-specs.md#pages)), and for its `fields`:

```json
{
  "properties": {
    "fields": { "required": ["recipient"], "properties": { "recipient": { "type": "string" } } },
    "signature": { "type": "string" }
  }
}
```

- The keys in its `properties` are the ones the type adds; any other key that is not shared is reported. A type without a schema adds none.
- It says which options the app reads go under `options.icv`, for its pages and, if it has them, their sections: the shared check only requires `options.icv` to be a mapping. `_cv`'s takes `theme`, `adjust` (which the shared check reads, see [Adjusting sizes](tech-specs.md#adjusting-sizes)), `sort` and `compact` for a page, and `sort`, `compact` and `class` for a section, so each is reported where it means nothing.
- `fields` is the page's own content. The shared check only requires it to be a mapping; the type says what goes in it.
- It can refer to the shared schemas in `definitions/schemas/`, as a block type's can.
- A page that does not match still renders: each problem is a warning, shown next to the editor and by **Doctor**.
