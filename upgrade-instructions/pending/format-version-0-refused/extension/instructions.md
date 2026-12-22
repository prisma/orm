---
changes:
  - id: format-version-0-refused
    summary: |
      A bundled `migration.json` or `migrations/refs/head.json` without `"formatVersion"`, as a release candidate wrote it, is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot with `"schemaVersion"` in its place with `CONTRACT.FORMAT_VERSION_MISSING`, so the extension fails to load. Release candidates up to `8.0.0-rc.29` read such a file. Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide on the extension package, then rebuild and republish it.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
---

## `format-version-0-refused`

`8.0.0-rc.26` added `formatVersion` to every file Prisma stores, and its upgrade guide shipped a script that adds it to existing files. The release candidates from `8.0.0-rc.26` to `8.0.0-rc.29` still read a bundled `migration.json` or head ref without it, so an extension could skip that script. This release reads only files that have it, so an application that installs such an extension cannot load it: a bundled `migration.json` or head ref without `formatVersion` is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot that still has `"schemaVersion": "1"` with `CONTRACT.FORMAT_VERSION_MISSING`.

Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide. Run it from the folder that holds the skills copy, usually the repository root, once for each extension package folder, and give it that folder; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts <folder>
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. Then rebuild and republish the extension. The script adds `"formatVersion": 1` to each file that lacks it and changes nothing else, so no hash changes.
