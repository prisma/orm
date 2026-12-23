---
changes:
  - id: supabase-tables-observed
    summary: "`db verify` and `db sign` no longer fail on differences in the `auth` and `storage` tables Supabase owns; run `prisma contract emit` to replace the stored copy of the extension's contract."
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-extension-supabase/pack(?![\w/-])'
  - id: undeclared-policies-on-observed-tables
    summary: "On PostgreSQL, `db verify` without `--strict` no longer warns about a row-level security policy that the contract does not declare on an `observed` table. Pass `--strict` to list it."
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@@control\(\s*observed\s*\)'
        - '\b(?:control|defaultControlPolicy)\s*:\s*[''"`]observed[''"`]'
---

## `supabase-tables-observed`

Supabase changes its own `auth` and `storage` tables between platform versions. `db verify` and `db sign` used to fail when a table differed from the one `@prisma/orm-extension-supabase` describes. The new version of the extension makes these differences warnings, which `db verify` lists under "Schema warnings".

The commands read a copy of the extension's contract that the project keeps under `migrations/snapshots/`, so the old behaviour stays until that copy is replaced. After installing the new version, run this for each config that lists the extension, adding `--config <path>` for one that is not the project's `prisma.config` file:

```bash
prisma contract emit
```

It changes `"defaultControlPolicy"` from `"external"` to `"observed"` in `migrations/snapshots/<hash>/contract.json`, where `<hash>` is the hash in `migrations/supabase/refs/head.json`. Commit that file. Leave copies in other `<hash>` folders as they are. The hash covers the tables and roles and not this setting, so it stays the same, and a database that is already signed needs no migration and no new signature. If `db sign` failed before on these differences, run it now.

Then run `prisma db verify`. It passes when nothing else differs. A warning needs action only when the application queries the table or column it names, because that query can fail.

Both commands still fail when the role `anon`, `authenticated` or `service_role` is missing, and when one of your own foreign keys into a Supabase table, or the table it points to, is missing. If a script relies on `db verify` failing when another Supabase table or column is missing, make it read `db verify --json` instead. The entry of `result.spaces` with `"spaceId": "supabase"` has a `warnings` list, and the `path` of each warning names the object, such as `["database", "storage", "iceberg_tables"]`.

## `undeclared-policies-on-observed-tables`

This applies to PostgreSQL tables whose control policy is `observed`, from `@@control(observed)`, `control: 'observed'` or `defaultControlPolicy: 'observed'`. When the database has a row-level security policy on such a table that the contract does not declare, `db verify` used to list it as a warning. It now lists it only with `--strict`, as it already did for undeclared columns and indexes. The exit code does not change: it was a warning before and still is with `--strict`.

Nothing has to change unless you rely on that warning to notice new policies, which can change who reads or writes the rows. In that case, run:

```bash
prisma db verify --strict
```

`--strict` also reports other undeclared objects, and those can fail the check: for example, a table that no contract declares, or an extra column or index on a `managed` table.
