# Built-in block types

The app ships block types of its own, in `src/app/definitions/blocks/`, next to a theme that lays them out, `_default`. Their names start with `_`, so they never clash with yours, and their fields are named as in [JSON Resume](https://jsonresume.org/schema), one type per section, so a CV made of them maps onto it field for field. Use them as they are, or next to block types of your own.

- Fields are flat: `_basics` holds its location as `address`, `postalCode`, `city`, `region` and `countryCode`, and its profiles as a field each, named after the network, so a page can override or hide each one.
- Dates are `yyyy`, `yyyy-mm` or `yyyy-mm-dd`; an empty `endDate` means ongoing (Present).
- Bullets, JSON Resume's `highlights`, are the block's `content`, as in any block type, with headings for groups.
- Each declares its [roles](block-types.md#roles), so lists, labels and sorting work with its names.

| Type | JSON Resume | Fields | Roles: title, dates |
| --- | --- | --- | --- |
| `_basics` | `basics` | `name`, `label`, `image`, `email`, `phone`, `url`, `linkedin`, `github`, any other profile (`mastodon: "@me"`), `address`, `postalCode`, `city`, `region`, `countryCode`, `summary` | `name` |
| `_work` | `work` | `name`, `position`, `location`, `url`, `description`, `startDate`, `endDate`, `summary` | `name`; `startDate` – `endDate` |
| `_volunteer` | `volunteer` | `organization`, `position`, `url`, `startDate`, `endDate`, `summary` | `organization`; `startDate` – `endDate` |
| `_education` | `education` | `institution`, `studyType`, `area`, `url`, `startDate`, `endDate`, `score`, `courses` (a list) | `institution`; `startDate` – `endDate` |
| `_award` | `awards` | `title`, `date`, `awarder`, `summary` | `title`; `date` |
| `_certificate` | `certificates` | `name`, `date`, `issuer`, `url` | `name`; `date` |
| `_publication` | `publications` | `name`, `publisher`, `releaseDate`, `url`, `summary` | `name`; `releaseDate` |
| `_skill` | `skills` | `name`, `level`, `keywords` (a list) | `name` |
| `_language` | `languages` | `language`, `fluency` | `language` |
| `_interest` | `interests` | `name`, `keywords` (a list) | `name` |
| `_reference` | `references` | `name`, `reference` | `name` |
| `_project` | `projects` | `name`, `description`, `entity`, `type`, `url`, `startDate`, `endDate`, `roles` and `keywords` (lists) | `name`; `startDate` – `endDate` |
| `_paragraph` | `basics.summary`, say | none: its content, one paragraph per item | |

In `_basics`, a field it does not list is a profile: its name is the network, and its value is shown with the contacts, as written (a URL is linked).

Labels for the words the templates add (`Score`, `Courses`, `Roles`, `Keywords`, `Present`, the date format, the list separator) are in English, Spanish and Chinese, in the app's `locale.yml` and each type's `type.yml`; your database's `locale.yml` overrides them. The templates share `_macros.njk`, which your templates can import too: `{% import "_macros.njk" as icv with context %}`.
