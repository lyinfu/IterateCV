# Themes

A theme lays out a page: it turns the page's sections, whose blocks are already rendered by their block types (see [block-types.md](block-types.md)), into one HTML file. A page picks its theme with `options.icv.theme`; without one, it gets its page type's default, else `general.defaultTheme` from `config.yaml` (`_default`, the app's own, when that is not set either).

A theme is a directory in the database's `definitions/themes/`, named after the theme, with a `theme.yml`.

## `theme.yml`

```yaml
name: Modern
description: Sans-serif with an accent colour.
# The type of page it lays out; _cv when left out. The app offers a theme only for pages of its type.
pageType: _cv
# The version of its page type's contract it follows, see below
contract: 1
# Paths are relative to the theme's directory
layout: ../default/layout.njk
style: style.css
# Optional: this theme's own HTML for some block types
templates:
  employment: templates/employment.njk
# Optional: default options, and the theme's own keys that a page keeps from its sections
options:
  icv: { compact: true }
  accent: teal
localOptions: [band]
```

| Key | |
| --- | --- |
| `name`, `description` | shown in the app |
| `pageType` | the [page type](page-types.md) it lays out, `_cv` when left out |
| `contract` | the version of its page type's [contract](#the-contract) it follows; `0` (none) when left out |
| `layout` | the Nunjucks template that produces the page's HTML |
| `style` | the theme's CSS |
| `templates` | replaces the template of a block type, for pages in this theme |
| `options` | default options, for every page and section in this theme that does not set them; under `icv`, any the app reads but `theme` and `adjust`, which are the page's (see [Options](tech-specs.md#options)) |
| `localOptions` | the theme's own option keys that a page does not pass down to its sections |
| `extends` | another theme, to take what this file leaves out from, see below |

**Paths** can point anywhere inside the database, so themes can share a layout or a stylesheet, or take one from `blob/`. The example `modern` theme reuses `default`'s layout, has its own style, and shows employment locations with its own template.

## `extends`

A theme can name another one to build on:

```yaml
name: Modern, green
extends: modern
style: style.css
```

It takes the other theme's layout, templates, options, page type and contract, unless it gives its own: its `layout` replaces the other's, its `templates` and `options` replace the other's one at a time, its `localOptions` add to the other's, and its `style` comes after the other's CSS. So a theme that changes a few things only holds those: here, a stylesheet that sets a different accent colour. The other theme can extend another in turn. A theme cannot extend one for another page type, and a circle of themes is reported.

## The layout

The layout gets:

| Variable | |
| --- | --- |
| `page` | the page's data, with its `id` |
| `options` | the page's options in effect, with the defaults |
| `lang`, `theme` | the page's language, and the theme (`id`, `name`) |
| `dir` | the language's direction, `ltr` or `rtl` (Arabic, Persian, Hebrew, Urdu, …): put it on `<html dir="{{ dir }}">`, as browsers take the direction from there, not from `lang` |
| `sections` | each with `title`, `options` (in effect), `classes`, and `blocks`, each already rendered to `html` |
| `baseCss` | the app's own styles, for the boxes that show a block that cannot be rendered |
| `style` | the theme's CSS, with that of the themes it extends |

The style is inlined into the page, so a rendered page is a single file. The example `default` layout:

```njk
<body class="cv theme-{{ theme.id }}">
<main class="cv-page">
{% for section in sections %}
<section class="{{ section.classes }}">
{% if section.title %}<h2 class="cv-section__title">{{ section.title }}</h2>{% endif %}
{% for block in section.blocks %}{{ block.html | safe }}
{% endfor %}
</section>
{% endfor %}
</main>
</body>
```

`section.classes` holds `cv-section`, `cv-section--<n>` (its place, from 1), `cv-section--compact` when the section's `options.icv.compact` is in effect, and the section's `options.icv.class`.

## Styling

Style blocks by the class names that block templates share (`cv-entry__title`, `cv-content`, …, listed in [block-types.md](block-types.md#html-classes)), and by `cv-block--<type>` for one type only. A theme styled this way works with block types written after it.

Pages are printed with [Paged.js](https://pagedjs.org) in the app's Pages mode and for **Print pages…**, so `@page` rules (size, margins) apply. Keep the page readable on screen too: the plain preview shows the HTML as it is.

## The contract

A page type defines a contract, in its `type.yml` (see [page-types.md](page-types.md)): what a theme for it takes from the app, so the app can change the page without knowing the theme's CSS. A theme says which version it follows with `contract`; one newer than its page type defines is reported. Version 1 is the base part, which every page type for paged documents includes: the sizes a page can adjust, for example to fit on fewer pages.

### Sizes a page can adjust

A theme takes these sizes from CSS custom properties, set on `:root`:

| Property | | `_default` |
| --- | --- | --- |
| `--icv-font-size` | the base font size, on `html`; the theme's other sizes are relative to it, in `rem` or `em` | `10pt` |
| `--icv-line-height` | the body's line height, a number | `1.25` |
| `--icv-page-margin` | the page margins on screen, as `padding` | `13mm 15mm 12mm` |
| `--icv-section-gap` | the space before a section | `5mm` |
| `--icv-block-gap` | the space after a block | `2.5mm` |

```css
:root { --icv-font-size: 10pt; --icv-line-height: 1.25; --icv-page-margin: 13mm 15mm 12mm; }
html { font-size: var(--icv-font-size); }
body { font: 1rem/var(--icv-line-height) serif; }
.cv-page { padding: var(--icv-page-margin); }
@page { margin: 13mm 15mm 12mm; }
```

With `--icv-font-size` on `html`, `rem` is a share of the theme's font size rather than the browser's 16px: a theme that extends one following the contract, such as `_default`, sizes in `rem` from it (`1.25rem` is 12.5pt on a 10pt page), and sets `--icv-line-height` for the line height.

`@page` cannot read custom properties, so it repeats the margin; the app overrides both when a page sets its own, with [`options.icv.adjust`](tech-specs.md#adjusting-sizes). Sizes written as plain values, such as `font-size: 10pt` on `body`, stay as they are when a page adjusts them. How blocks break across pages is left to the theme.

## Checking a theme

**Tools → Themes** lays each theme out as printed, on a page that uses it or else another of its page type, at the theme's own sizes, and reports:

- sizes a theme with a contract does not set, sets to something other than a plain length (or, for the line height, a number), or sets but never uses; the margins are laid out by `@page` in print, so only whether `--icv-page-margin` is set, and to a plain value, is checked;
- a theme that uses the sizes without stating a contract;
- fonts that did not load from their `@font-face`, that are not installed, or that come from the computer rather than the theme, so another computer may set the page in a different font and lay it out differently.

The fonts are checked on the computer the app is open on.
