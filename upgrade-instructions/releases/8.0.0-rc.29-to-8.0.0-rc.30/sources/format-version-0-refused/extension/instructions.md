---
changes:
  - id: format-version-0-refused
    summary: |
      A bundled `migration.json` or `migrations/refs/head.json` without `"formatVersion"`, as a release candidate wrote it, is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot with `"schemaVersion"` in its place with `CONTRACT.FORMAT_VERSION_MISSING`, so the extension fails to load. Release candidates up to `8.0.0-rc.29` read such a file. Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide on the extension package, then rebuild and republish it.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
---

## `format-version-0-refused`

`8.0.0-rc.26` added `formatVersion` to every file Prisma stores, and its upgrade guide shipped a script that adds it to existing files. The release candidates from `8.0.0-rc.26` to `8.0.0-rc.29` still read a bundled `migration.json` or head ref without it, so an extension could skip that script. This release reads only files that have it, so an application that installs such an extension cannot load it: a bundled `migration.json` or head ref without `formatVersion` is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot that still has `"schemaVersion": "1"` with `CONTRACT.FORMAT_VERSION_MISSING`.

Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide. Run it from the folder that holds the skills copy, usually the repository root, once for each extension package folder, and give it that folder in place of `.`, which is the working directory. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. The script puts `"formatVersion": 1` in each file that lacks it, in place of `"schemaVersion": "1"` in a contract. From a ref file it also removes any field a ref does not have, and lists each one. No hash changes. A contract that has never had that guide's `contract-hash-inputs` step also needs it: follow the guide for what to do before and after it. When every file is upgraded, rebuild and republish the extension.
