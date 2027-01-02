# IterateCV

CVs built from a directory of YAML records, stored as Markdown frontmatter. Each block type has its own JSON Schema and Nunjucks template; each theme consists of a layout (Nunjucks) and a style (CSS), and a local web app manages it all. Records stay in plain files, so they can be read and edited in Obsidian, a text editor, or by an AI.

> [!NOTE]
>
> The web app is at an early stage, and more changes are on the way.

## Walkthrough
https://github.com/user-attachments/assets/7e06dca7-4286-46b9-b178-2ef3dbe99fd2

## Why This Project

It is designed for scenarios where:

- Documents are assembled from modules, like Lego blocks.
- Data stays updated when a block is updated.
- Experiences/items can be rearranged instead of copy-pasted and reformatted.
- Page rendering is unified.
- Data is fully controlled in plain-text files.
- Data is portable and suitable for use in AI conversations.
- Views are flexible and compatible with Obsidian.
- Multiple languages are supported.

## Basic Elements and Workflow

The concepts are the same as in [v1](docs/v1/README.md): **blocks** (an experience, a skill, …) are arranged into **sections** of a **page**. Pages have a type; a `_cv` page represents one CV.

Basically, data entries are modelled in YAML and stored in Markdown frontmatter in a flat-file vault:

- Bullet points are represented as lists.
- An element such as an experience is modelled as a **block**, containing bullet points or customisable fields in YAML format inside a Markdown file.
- A CV/resume is modelled as a **page**, containing blocks wrapped in **sections**, also defined in YAML inside a Markdown file.
  - Blocks can be reused with Obsidian-style links.
- Storage is flat-file-based and uses Markdown.
- Rendering is HTML-based.
  - Layout is calculated by Nunjucks, the template engine.
  - CSS stylesheets can be applied to adjust the appearance.

If stored in an Obsidian vault, you can build custom queries using Obsidian Bases or Dataview.

> [!NOTE]
>
> Coming from v1 and looking for the Obsidian vault? See [Migrating from v1](docs/migration.md#migrating-from-v1). The v1 docs are in [`docs/v1`](docs/v1/README.md), and the v1 vault is in [`legacy/v1/IterateCV`](legacy/v1/IterateCV).

## At a Glance

### Screenshots

![A glimpse of the UI](assets/ui-overview.jpg)

### Example of Exported PDFs

- [Default theme (English)](<assets/Export Example - Default EN.pdf>)
- [Default theme (Chinese)](<assets/Export Example - Default ZH.pdf>)

## Get Started

### Running

Requires Node 20.11 or later (tested on 22).

Clone this repository, then try the demo with the example database:

```sh
npm install
npm run demo
# Visit http://localhost:4828/
```

### Using Your Own Data

The app reads its settings from `config.yaml`, which is your own and is not tracked by git. Create it from the example:

```sh
cp config.example.yaml config.yaml
```

Then point `general.dataDir` at your database. It is relative to `config.yaml`, and a directory outside this repository keeps your data safe when you update the app. Then run:

```sh
npm start
```

Starting fresh? Create an empty folder and point `general.dataDir` at it: `npm start` makes a new database there, ready for the app's own block types and theme. (`node src/app/cli.js init` does the same without starting the app.)

New settings may be added to `config.example.yaml` over time. Settings missing from your `config.yaml` take their default values, so you only need to copy the ones you want to change.

### Useful Commands

```sh
npm test
npm run doctor                   # Check the whole database
node src/app/cli.js init         # Make a new database in general.dataDir, an empty folder
node src/app/cli.js render <page-id> -o cv.html
node src/app/cli.js port <page-id> -o portable.icv.md
node src/app/cli.js upgrade --dry-run   # After updating the app: show what upgrading your database would change
node src/app/cli.js upgrade --dry-run --as-patch upgrade.patch   # The same, as a patch file to open in a diff viewer
node src/app/cli.js upgrade --apply --backup <folder>   # Confirm a checklist, copy the database into <folder>, then upgrade it
```

Each command reads `config.yaml`. Add `-c config.example.yaml` to run it against the example database instead, e.g. `node src/app/cli.js render default-en-3fr8ws -c config.example.yaml -o cv.html`.

To see where the pages break before printing, switch the preview from **Sheet** to **Pages**; you can zoom it from the same bar. To export a PDF, use **Print pages…** in the same bar and choose *Save as PDF* in the print dialog: the pages break exactly as in the **Pages** view. (**Open in tab** opens the page as is; printed from there, the browser decides where pages break.) The theme's stylesheet sets the paper size and margins using `@page`. When a page runs over by a little, the **▾** beside **Pages** says how many pages it takes and can shrink it to fewer, making the gaps, margins, line height and text only as much smaller as it takes; save the result, or reset it from the same menu.

To keep a CV in view while you work through its blocks, press **Pin** above the preview, or right-click the CV in the sidebar and choose **Pin in preview**: it stays on that CV as you open other files, and still updates as you edit anything it shows. **Current file** switches the preview back to what you are editing without losing the pin; **×** removes it.

Right-click a page or block in the sidebar for more: open it in a new tab, copy its link, duplicate it, make a variant, or delete it, without opening it first.

**Tools** at the top of the sidebar lists the app's tools. To see how two blocks or pages differ, open **Compare** and drag them in from the sidebar, or right-click one and choose **Compare with…**. **Themes** checks each theme on a page: whether pages can adjust its sizes, and the fonts its text is set in on your computer. **Print set (alpha)** prints several pages as one document, each in its own theme and language, such as a CV in two languages: drag them in from the sidebar, put them in order, and press **Print…**. In Safari, choose the paper size in the print dialog; sheets print slightly smaller there, as with **Print pages…**.

## Technical Design

See the [technical specifications](docs/tech-specs.md) for the app's structure, record formats, API and more.

## Looking into the Formats

Data is stored in frontmatter.

### Experience in Blocks

An experience looks like this:

```md
---
type: employment
lang: en
title: Speedwagon
fields:
  StartDate: 1987-01-01
  EndDate: 1989-12-31
  Location: Japan/Egypt
  FormalName: Stardust Crusaders Expedition
  Position: Paranormal Investigator
content:
  - Led a team of Stand users across continents, eliminated suspicious flesh buds, and upheld cosmic balance
  - Deployed Hermit Purple for remote espionage, gathering intel without blowing up hotel telephones
  - ...
---
%% Managed by IterateCV: edit the properties above. %%
```

Other basic elements, such as skills, follow a similar format and can be defined by you.

### CVs in Pages

A CV is a page with the type indicator `_cv`.

**Blocks** are grouped into **sections**, and **sections** are grouped into a **page**. A section is needed for a CV to reference a block. You can leave the section title empty to make it implicit.

```yaml
type: _cv
title: Joseph Joestar — Parody (EN)
remarks: Uses the parody variant and the Modern theme.
lang: en
sections:
  - blocks:
      - use: "[[joseph-joestar-4k7m2q.icv]]"
  - title: EXPERIENCE
    blocks:
      - use: "[[speedwagon-parody-5mz1rk.icv]]"
      - use: "[[stardust-leadership-3nv6ty.icv]]"
        fields:
          FormalName: A new name
        content:
          - "This page overrides the content for itself only"
```

Reuse a block's content with the `use` keyword. Entries in `fields` can be partially overridden, while `content` can be fully overridden.

### Other Features

- [Built-in block types](docs/built-in-types.md), named as in JSON Resume
- [Custom block types](docs/block-types.md)
- [Custom themes](docs/themes.md)
- [Sorting options](docs/tech-specs.md#sorting)
- [Shrink to N pages](docs/tech-specs.md#adjusting-sizes), from the **▾** beside **Pages** above the preview, when a page runs over by a little
- [Portable pages](docs/tech-specs.md#portable-pages-references), which carry copies of their blocks, for taking a page elsewhere and back
- [Archiving](docs/tech-specs.md#archiving), [retiring](docs/tech-specs.md#retiring-in-bulk) and [replacing](docs/tech-specs.md#replacing-a-block) blocks, so old pages and blocks can step aside without being lost; deleted files go to a [trash](docs/tech-specs.md#deleting) first
- [Filtering the sidebar](docs/tech-specs.md#the-app), in the style of Obsidian's search (`type:award -is:archived`)
- [**Doctor**](docs/tech-specs.md#fault-tolerance-mechanism) for error detection
- [**Compare**](docs/tech-specs.md#the-app) to see how two pages or blocks differ
- [**Themes**](docs/themes.md#checking-a-theme) to check a theme's fonts, and whether pages can adjust its sizes

## Expected Programming Skills

- Markdown syntax
- YAML syntax
- Obsidian bidirectional links
- HTML/CSS basics
  - For manipulating layout elements
- JavaScript basics
  - For logic and contributions

## Risk Disclosure

> [!IMPORTANT]
>
> Starting with v2, the frontend app is written with the help of AI (Claude Code). The author comes from a data/backend development background.

- Back up your data regularly, especially before a migration.
- The web app is at an early stage, so there may be bugs.
- If rendering fails, your data is still safe as plain text in the Markdown files: you can always copy it into a word processor to build your resume.

## References

- [Nunjucks Templating](https://mozilla.github.io/nunjucks/templating.html)
- [CSS Cheat Sheet](https://htmlcheatsheet.com/css/)
- [JavaScript Cheat Sheet](https://htmlcheatsheet.com/js/)
- [Markdown Cheat Sheet](https://www.markdownguide.org/cheat-sheet/)
- [How to Take Smart Notes](https://www.goodreads.com/book/show/34507927-how-to-take-smart-notes)
