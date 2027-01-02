# Block types

A block's `type` names its **block type**: what fields it has and how it turns into HTML. Block types live in the database's `definitions/` folder, next to the themes that lay out pages (see [themes.md](themes.md)). This file is for writing your own; [tech-specs.md](tech-specs.md) describes the records that use them.

## The `definitions/` folder

```text
definitions/
├── blocks/<type>/     a block type: template.njk, schema.json, type.yml
├── pages/<type>/      a page type: type.yml, schema.json, see page-types.md
├── themes/<theme>/    a theme, see themes.md
├── schemas/           shared JSON Schemas, referenced by their $id (e.g. "common#/$defs/date")
├── locale.yml         labels for every type, per language ("Present", the date format, …)
└── *.njk              anything templates import or include, such as macros.njk
```

The app reloads definitions when a file in this folder changes, and shows their problems next to the editor and in **Doctor**.

### Names starting with `_`

Names starting with `_` are kept for the app's own definitions, in `src/app/definitions/`: the page type `_cv`, the [built-in block types](built-in-types.md), the theme `_default`, the schema `_common` and `_macros.njk`. Here, a block type, page type, theme, schema `$id` or top-level template file whose name starts with `_` is reported and left out, so the app's own can never clash with yours. The app's load first and yours sit next to them: your templates can import theirs, and your `locale.yml` overrides their labels.

## A block type

A block type is a directory in `definitions/blocks/`, named after the type: `definitions/blocks/employment/` for `type: employment`.

### `template.njk` (required)

A [Nunjucks](https://mozilla.github.io/nunjucks/templating.html) template that renders one block. It gets:

| Variable | |
| --- | --- |
| `block` | the resolved block (`use` followed, page overrides applied): `fields`, `content`, `id` (empty for a block written in a page), `type`, any other key it has, and `groups`: its content grouped by heading, with hidden headings (those starting with `-`) left out, as `[{heading, items}]` |
| `labels` | the labels for the page's language, see below |
| `options` | the section's options in effect, the page's and the defaults included (see [Options](tech-specs.md#options)), so a template can be switched per page or per section with parameters of your own; what the app reads is under `options.icv` |
| `page`, `section`, `lang`, `theme` | the page's data, the section's, the page's language, and the theme (`id`, `name`) |

Autoescaping is on: data goes through `md` or `mdi` to allow Markdown and HTML.

The block's HTML is wrapped by the app in `<div class="cv-block cv-block--<type>" data-id="<id>">`, so a template writes only what is inside it.

### `type.yml` (optional)

```yaml
name: Employment
description: A job or role.
# Labels this type adds or changes, per language; see Labels
labels:
  en:
    position: Position
  zh:
    position: 职位
# Which fields the app reads, and for what; see Roles
roles:
  title: FormalName
  start: StartDate
  end: EndDate
# The data a new block of this type starts with, in the app, under a `title`;
# an empty date ("") is written empty (null), since "" is no date
skeleton:
  fields:
    FormalName: ""
    StartDate: ""
  content:
    - ""
```

#### Roles

`roles` tells the app which of the type's fields it reads, so the app works whatever you call them:

| Role | The app uses it for |
| --- | --- |
| `title` | the block's name in lists and labels, when it has no `title`; a new block's name fills it in |
| `start` | the built-in sorts (`date`, `oldest`): newest first by `start`, or `date` for a block without one |
| `end` | when it ended; empty while ongoing |
| `date` | the date of a one-off, such as an award |

A type has only the roles it lists: without them, its blocks are named by their `title` alone and the built-in sorts leave them undated. Rules you write for `sort` still name fields.

### `schema.json` (optional)

A JSON Schema (2020-12) for the resolved block, as the template gets it (without `id`). A block that does not match it still renders: each problem is a warning, shown next to the editor and by **Doctor**. Dates are strings (`1938-03-01`, `1938-03`, `1938`), so check them with `"format": "partial-date"`; `schemas/common.json` in the example database has `date`, `optionalDate`, `optionalText` and `content` to refer to:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["fields"],
  "properties": {
    "fields": {
      "type": "object",
      "required": ["FormalName", "StartDate"],
      "properties": {
        "FormalName": { "type": "string", "minLength": 1 },
        "StartDate": { "$ref": "common#/$defs/date" }
      }
    },
    "content": { "$ref": "common#/$defs/content" }
  }
}
```

**Values are read as the schema types them.** YAML guesses a type from how a value is written: `Position: 2020` and `StartDate: 1938` are numbers unless they are quoted. Give each field the type you mean (`"type": "string"` for text, `"number"` or `"integer"` for numbers) rather than a mix, and the app reads it that way for checks and templates, without changing the file:

- In a field of text (dates included), a number or `true`/`false` is read as text: `2020` as `"2020"`.
- In a field of numbers, text that is a plain number, written just as the number prints (`"1999"`, `"1.5"`), is read as a number; other text (`"007"`, `"abc"`) is not, and is a warning.
- A choice is read as the option it spells, so `2020` matches `"2020"` in an `enum`.
- Content items are text: `- 2020` is `"2020"`.
- Empty values are read as written: `""` stays `""`, and `Field:` stays null, for templates that tell them apart.

Fields no schema describes, and types without one, are read as written. In `common.json`, `text` is a string and `optionalText` a string or null.

The schema of `fields` also lays out the [Fields view](tech-specs.md#the-app), every `$ref` followed:

- `properties` gives the fields and their order, and `required` marks them; `"additionalProperties": false` leaves out **+ Field**.
- `title` is shown in place of the field's name, and `description` under it.
- `"type": "string"`, `"number"` (or `"integer"`) or both is a text input: where it takes numbers, a plain number (`56`, `1.5`, but not `007` or `1e3`) is written as a number, and anything else as text; `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum` and `multipleOf` are checked as you type; `"format": "partial-date"` a date; `enum` (or `const`) a choice; `"type": "boolean"` a checkbox; `"type": "array"` with `items` of text a list. `null` in a type, an `enum` or an `anyOf` lets a field be emptied to nothing (`Field:`); an `anyOf` branch with no type (`{}`) takes anything, so it makes a text input that also takes numbers. Any other shape is left to the Raw view.

A database from before the Fields view checks dates with a `pattern`: they still work, and are edited as text. Change the `date` of its `common.json` to the format to edit them as dates.

## Labels

`labels` in a template are, for the page's language: `locale.yml`, then the type's own `labels` on top. A label missing in that language comes from the app's `defaultLang`, then from English.

```yaml
# definitions/locale.yml
en:
  dateFormat: "MMM. yyyy"
  present: Present
  undated: n.d.
es:
  dateFormat: "d 'de' MMMM 'de' yyyy"
  present: Actualidad
zh:
  dateFormat: "yyyy.MM"
  present: 至今
```

## Filters

| Filter | |
| --- | --- |
| `md` | Markdown, as blocks (paragraphs, lists) |
| `mdi` | Markdown, inline: for titles and list items |
| `date(format, fallback)` | a date in a [date format](#date-formats); `fallback` is used when there is no date (e.g. `labels.present` for an end date) |
| `groups` | content grouped by heading, as `block.groups` |
| `compact` | a list without empty values |
| `quoteComma` | quotes a value that holds a comma |

### Date formats

A date format is one string, as in [date-fns](https://date-fns.org/docs/format): letters stand for parts of the date, and names follow the page's language.

| Part | | `1938-03-05` in en, es, zh |
| --- | --- | --- |
| `yyyy`, `yy` | year | 1938, 38 |
| `MMMM`, `MMM` | month name, long or short | March, Mar; marzo, mar; 三月, 3月 |
| `LLLL`, `LLL` | the same, as the name reads on its own | for languages such as Russian: `d MMMM` is 5 марта, `LLLL` is март |
| `MM`, `M` | month number | 03, 3 |
| `dd`, `d` | day | 05, 5 |

Other text goes in single quotes, and `''` is a quote mark: `d 'de' MMMM 'de' yyyy` gives *5 de marzo de 1938*. Text without letters needs none: `yyyy.MM`, `dd/MM/yyyy`, `yyyy年M月d日`. A word outside quotes that is not a part renders as it is, with a warning.

Dates can be partial (`1938`, `1938-03`). A part the date does not have is left out with the text after it, or, when none follows or that text closes a bracket, the text before it; a bracket left without its partner goes too:

| Format | `1938-03-05` | `1938-03` | `1938` |
| --- | --- | --- | --- |
| `MMMM d, yyyy` | March 5, 1938 | March 1938 | 1938 |
| `d 'de' MMMM 'de' yyyy` | 5 de marzo de 1938 | marzo de 1938 | 1938 |
| `yyyy年M月d日` | 1938年3月5日 | 1938年3月 | 1938年 |
| `dd/MM/yyyy` | 05/03/1938 | 03/1938 | 1938 |
| `yyyy (MMM)` | 1938 (Mar) | 1938 (Mar) | 1938 |

## Macros

Put helpers several types share in a file of their own and import it `with context`, so that dates in it follow the page's language: `{% import "macros.njk" as cv with context %}`. Without it, a macro does not see the page, and month names are in English. The example database's `macros.njk` has `cv.dates(fields, labels)` (start – end, with "Present" for no end) and `cv.content(groups, asList=true)` (content as lists, each group under its heading).

## HTML classes

Themes style blocks by class names, not by what is inside a template, so a block type looks right in every theme when its template uses these names. Use them where they fit, and add your own for the rest:

| Class | |
| --- | --- |
| `cv-block`, `cv-block--<type>` | the block's wrapper, written by the app |
| `cv-block--raw` | a `raw` entry's wrapper, written by the app |
| `cv-error` | a block that cannot be rendered, written by the app in its place |
| `cv-entry__header` | the line with the title and the dates |
| `cv-entry__title` | the entry's name: the company, the school, the award |
| `cv-entry__dates` | its dates |
| `cv-entry__aside` | what goes beside the title, such as the dates and the location |
| `cv-entry__subtitle` | the role, the degree, the line below the title |
| `cv-entry__degree`, `cv-entry__location` | details below the title |
| `cv-entry__detail` | a line of details, such as "Courses: …" |
| `cv-entry__summary` | a short paragraph about the entry |
| `cv-content` | the content: a `<ul>`, or a `<p>` per item |
| `cv-content__heading` | a content heading |
| `cv-profile__name`, `cv-profile__label`, `cv-profile__contacts`, `cv-profile__profile`, `cv-profile__address`, `cv-profile__avatar` | a profile's parts |

The layout of the page adds `cv-page`, `cv-section` and `cv-section__title` around the blocks; see [themes.md](themes.md).
