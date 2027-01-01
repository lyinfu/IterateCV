# Migration

## General Guidance

1. **Update the legacy iterate-cv to v1.0.0 or above**
   - YAML CV is supported starting from v1.0.0 for the legacy format, which was designed for Obsidian vault integration.
   - Check the release notes for breaking changes.

2. **Back up the whole repository**
   - Create a full backup of the repository, including the source code, configuration, and existing data.
   - Keep the original v1 vault intact as a fallback.

3. **Migrate types**
   - List the v1 types and formatters in use, then either:
     - Use the new v2 types by mapping the v1 types to them properly, and register the formatters in the old code registry, or
     - Migrate formatters from v1 into v2 by creating new types in v2

   - Check that all existing fields and formatting behaviours are accounted for.

4. **Perform a dry run with all blocks and pages**
   - Run the migration against all existing blocks and pages.
   - Check for missing fields, unsupported types, broken references, and data conversion errors.
   - Do not overwrite the original data during this stage.

5. **Start a new server and inspect the results**
   - Run the migrated data using the new application version.
   - Check whether blocks and pages render correctly.
   - Look for runtime errors, missing content, and unexpected layout changes.

6. **Adjust accordingly**
   - Fix migration mappings, type definitions, and formatters based on the issues identified.
   - Repeat the dry run and validation until the results are satisfactory.

7. **Perform the final migration and copy the output to a new post-migration vault**
   - Run the migration again with the corrected configuration.
   - Copy the migrated output into a new vault rather than modifying the original one.
   - Perform a final sanity check to ensure that the migrated data is complete and usable.

## Migrating from v1

```sh
node src/app/cli.js migrate path/to/vault --dry-run          # see what would happen
node src/app/cli.js migrate path/to/vault --to path/to/db    # do it
```

The vault is only read. `--to` gets a new database with the app's block types and themes, or an existing one. Nothing in it is overwritten: if any id is already taken, nothing is written. The result is checked with the doctor, and `migration-report.md` in the database lists what became what, what was left out and why, and every warning.

- **Blocks**: the notes in `600 Elements` (`--blocks`) whose name starts with a type code, e.g. `EMPEN1 Speedwagon 1`. Fields come from the frontmatter and inline fields (`Key:: value`, `# Key:: value`, `(key:: value)`), and `content` from the list items, under their headings; hidden `-` headings are kept. The type code gives the type and language: `EMPEN` is `employment` in `en`.
- **Variants**: a note whose name extends another's (`EMPEN1 Speedwagon 1` and `EMPEN1 Speedwagon`) becomes a block that `use`s it. It keeps only the fields that differ, and empties the ones it lacks, so it renders as before.
- **CVs**: the notes in `700 Applications` (`--pages`). Markdown CVs become sections from their headings and links; `0x...` headings take their title and options from the note's fields. YAML CVs keep their structure, with links and type codes updated and `references` rebuilt. `appendNewline: false` becomes `options.icv.compact: true`.
- **Language**: from the template (`en1`, `zh1`) of the layout note that renders the CV, else from most of its blocks.
- **Attachments**: a field that embeds a file (`Avatar:: ![[me.png]]`) gets a copy in `blob/` and points to it.
- **Ids** are the note names as slugs: `EMPEN1 Speedwagon 1` becomes `empen1-speedwagon-1`. With `--keep-names`, see below, they are the note names as they are.
- **Left out**: layouts, converter notes, overview notes, and notes without headings followed by links, as v1 rendered no CV from them. Also notes whose frontmatter or YAML cannot be read, and a note with the same name as another (links cannot tell them apart). Layout settings such as `NewlineHeight` and the lapisCV views are now the theme's job.
- **Your own types**: v1 type codes without a v2 equivalent are kept as the type name and listed in the report. Map them with `--types types.yml` (`PRJEN: {type: project, lang: en}`) and add `definitions/blocks/<type>/`.

Options:

- `--all`: also migrate the block and CV notes that would be left out, with a warning for each, since fixing or deleting them afterwards is easier than migrating them by hand. A block note without a type code gets no `type` (the doctor points at it) and its note name as `title`. Frontmatter or YAML that cannot be read is kept as text in `remarks`. An old CV without headings (like `RSMHB1`) whose links to blocks are divided by `---` gets one section without a title for each run of links. A CV with neither gets `sections: []`. A note with the same name as another is migrated as a block of its own, which CVs do not link to. Layouts and converter notes are still left out: they are code, not content.
- `--strip-codes`: where a note name becomes a `title` (variants, CVs, blocks without a type), the type code and the space after it are dropped: `EMPEN1 Speedwagon 1` is titled `Speedwagon 1`. A name that is only a code, like `PRFEN1`, stays as it is.
- `--keep-names`: ids are the note names as they are, so `EMPEN1 Speedwagon 1.md` becomes `EMPEN1 Speedwagon 1.icv.md`, linked as `[[EMPEN1 Speedwagon 1.icv]]`. Links from your other notes are fixed by adding `.icv`, and the files can be renamed later. Ids are unique per collection, ignoring case. A name that is taken gets a number (`EMPEN1 Acme 2`), and a name that cannot be an id (one with `#`, `|`, `^`, `[` or `]`, or too long for a file name) gets a slug. Both cases come with a warning.

The migrator lives in `lib/migrate/` and can be removed once v1 is no longer supported.
