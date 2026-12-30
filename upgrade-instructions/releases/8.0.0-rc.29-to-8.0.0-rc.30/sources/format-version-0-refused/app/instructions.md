---
changes:
  - id: format-version-0-refused
    summary: |
      A `migration.json` or a ref file without `"formatVersion"`, as a release candidate wrote it, is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a `contract.json` or snapshot with `"schemaVersion"` in its place with `CONTRACT.FORMAT_VERSION_MISSING`. Release candidates up to `8.0.0-rc.29` read such a file. Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide, which adds the version to each file and changes no hash.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
---

## `format-version-0-refused`

`8.0.0-rc.26` added `formatVersion` to every file Prisma stores, and its upgrade guide shipped a script that adds it to existing files. The release candidates from `8.0.0-rc.26` to `8.0.0-rc.29` still read a `migration.json` or a ref file without it, so a project could skip that script. This release reads only files that have it. A command that reads such a file stops, naming it: with `MIGRATION.FORMAT_VERSION_MISSING` for a `migration.json` or a ref file without `formatVersion`, and with `CONTRACT.FORMAT_VERSION_MISSING` for a `contract.json` or a snapshot under `migrations/snapshots/` that still has `"schemaVersion": "1"`.

Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide. Run it from the folder that holds the skills copy, usually the repository root, once for each Prisma project folder, and give it that folder in place of `.`, which is the working directory. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. It puts `"formatVersion": 1` in each file that lacks it, in place of `"schemaVersion": "1"` in a contract. From a ref file it also removes any field a ref does not have, and lists each one. No hash changes. A contract that has never had that guide's `contract-hash-inputs` step also needs it: follow the guide for what to do before and after it. Running it on files that already have the version changes nothing.
