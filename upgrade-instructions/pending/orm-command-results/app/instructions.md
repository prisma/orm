---
changes:
  - id: orm-json-results-renamed
    summary: |
      The `--json` result of every Prisma ORM command now uses one name per concept, carries no `ok`, `summary`, `timings` or `null`, and reports warnings in the envelope's `diagnostics`. Code that reads a field of a command's `result` must read the new names.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - '\b(?:fromContract|toContract|migrationsApplied|migrationsTotal|plannerWarnings|tieBreakReasons|nextSteps)\b'
        - '\bresult\??\.(?:ok|summary|timings|warnings|target|package|failures|records\[\d+\]\.(?:space|name|hash))\b'
        - '(?:orm init|migration (?:status|list|log|graph|show|check|plan|new|ref)|db (?:init|update|migrate|verify|sign|schema)|contract (?:emit|print|infer|format))[^\n]*--json'
  - id: db-migrate-show-is-dry-run
    summary: |
      `db migrate --show` is now `db migrate --dry-run`, as in `db init` and `db update`. `--show` stops with an error that names `--dry-run`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml,md}"
      matches:
        - 'db migrate[^\n]*--show\b'
        - '[''"]migrate[''"],\s*[''"]--show[''"]'
  - id: orm-init-failures-fail-the-run
    summary: |
      When `orm init` cannot install the dependencies or emit the contract, it now fails: `ok: false`, exit code 2, and the error `CLI.INIT_INSTALL_FAILED` or `CLI.INIT_EMIT_FAILED`. It exited 4 or 5 with `ok: true` before.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,sh,bash,yml,yaml}"
      matches:
        - 'orm init'
---

## `orm-json-results-renamed`

For every file matched by `detection` that reads the `result` of a Prisma ORM command's `--json` envelope, rename the fields below. A field not listed keeps its name. The published JSON Schema of each result is `@prisma/orm-toolchain/cli/<command>-output.schema.json`, such as `@prisma/orm-toolchain/cli/migration-status-output.schema.json`.

Throughout:

- `ok`, `summary` and `timings` are gone from every result. A command that checks something reports `outcome` instead of `ok`; read the envelope's `ok` and `exitCode` for whether the command ran.
- `null` is gone: a value that was `null` is now left out. Test with `=== undefined` or `in`, not `=== null`.
- A migration is `{ dirName, migrationHash, from, to }`: `name` is `dirName`, `hash` is `migrationHash`, `fromContract` is `from` and `toContract` is `to`. `from` is left out for a migration that starts from the empty contract.
- A contract space is `spaceId`, never `space`, in results and in each diagnostic's `meta`.
- The database target is `target: { familyId, id }`.
- Warnings that were fields of the result (`warnings`, `warning`, `plannerWarnings`) or message lines are diagnostics in the envelope's `diagnostics`, each with a `code`. A planner warning is `MIGRATION.PLANNER_WARNING`, with its `kind`, `refusedOperationClass`, `refusedStatement` and `leaveOut` in `meta`.
- The text of each applied statement (`appliedStatements[].description`) and of each schema issue explanation (`explanation.text`) is gone; the data beside it stays.

Per command:

| Command | Before | Now |
| --- | --- | --- |
| `migration list` | `spaces[].space`, `spaces[].migrations[].{name, hash, fromContract, toContract}` | `spaces[].spaceId`, `spaces[].migrations[].{dirName, migrationHash, from, to}` |
| `migration status` | `spaces[].space`; `currentContract: null`; `migrations[].status: null`; `diagnostics` in the result | `spaces[].spaceId`; `currentContract` left out; `status` left out; findings only in the envelope's `diagnostics`. Each space gains `state`: `up-to-date`, `pending`, `no-path`, `unsigned`, `unknown` or `signature-not-in-graph`. Read `state` where the summary sentence was read |
| `migration log` | `records[].{space, name, hash, fromContract, toContract}` | `records[].{spaceId, dirName, migrationHash, from, to}` |
| `migration graph` | `spaces[].space`, `contracts[].hash`, `migrations[].{name, hash, fromContract, toContract}` | `spaces[].spaceId`, `contracts[].storageHash`, `migrations[].{dirName, migrationHash, from, to}` |
| `migration show` | `migration.{space, name, hash, fromContract, toContract}` | `migration.{spaceId, dirName, migrationHash, from, to}` |
| `migration check` | `ok`, `failures[]` | `outcome`: `passed` or `failed`. Each failure is an `error` diagnostic: `code`, `where.path`, and `meta.spaceId` |
| `migration plan` | `from: null`, `warnings`, `plannerWarnings`, `dir`, `baselineDir`, `placeholderDirs` | `from` left out; warnings as diagnostics (`MIGRATION.PLAN_ORIGIN_FORKS`, `MIGRATION.PLANNER_WARNING`); `path`, `baselinePath`, `placeholderPaths` |
| `migration new` | `from: null`, `dir` | `from` left out; `path` |
| `migration ref list` | `refs: { <name>: { hash, invariants, policies } }` | `refs: [{ name, hash, invariants, policies }]`, sorted by name |
| `migration ref set` | `ref: "<name>"`, `hash`, `invariants`, `policies` | `ref: { name, hash, invariants, policies }` |
| `migration ref delete` | `ref: "<name>"`, `deleted: true` | `ref: { name }` |
| `migration ref policy set`, `show`, `delete` | `ref: "<name>"`; every setting in `policies` with `null` where undeclared; `changes[].before`/`after: null` | `ref: { name }`; an undeclared setting is left out of `policies`; `before`/`after` left out; `show` has no `changes` |
| `db init`, `db update` | `plan.targetId`; `advancedRef: null`, `plannedAdvanceRef: null`; `plannerWarnings` | `target: { familyId, id }`; refs left out when none moved; planner warnings as diagnostics |
| `db migrate` | `migrationsApplied`, `migrationsTotal`, `applied[]`; `pathDecision.{fromHash, toHash, refName, tieBreakReasons}`, `selectedPath[].invariants`; `--show` returned `{ migrations }` | `mode` (`plan` or `apply`) and `migrations[]` in both modes, each with `operationsExecuted` in `apply`; `pathDecision.{from, to, ref: { name }}`, `selectedPath[].providedInvariants`. Count with `migrations.length` |
| `db verify` | `ok`; two shapes (the schema-only shape under `--schema-only` and on schema drift); `target.{expected, actual}`; `schema.{summary, strict, warnings}`; `meta` | One shape: `mode`, `outcome` (`match`, `signature-mismatch` or `schema-drift`), `contract`, `target: { familyId, id }`, `signature` (with `targetId` when it names another target), `schemaVerification`, and when the schema was checked `strict`, `spaces[].{spaceId, issues, warnings}` and `unclaimed`. Exit code 4 is unchanged |
| `db sign` | `ok`, `spaces[].{space, status, schema}`, `advancedRefs[].space` | `spaces[].{spaceId, outcome, contract, previous, missingInvariants, issues}`, `advancedRefs[].spaceId` |
| `db schema` | `meta.dbUrl` | gone |
| `contract emit` | `outDir`, `rewrittenSnapshot.dir` | `outDir` gone, read the directory of `files.json`; `rewrittenSnapshot.path` |
| `contract print`, `contract infer` | `meta.dbUrl` | gone |
| `contract print` | `source` | `sourcePaths` |
| `orm init` | `target`, `package`; `prisma7: null`; `configRenamedTo: null`; `nextSteps`; `warnings` | `targetPackage: { name, shortName }`, `shortName` only for a listed package; `prisma7` and `configRenamedTo` left out; next steps in the envelope's `nextActions`; warnings as `CLI.INIT_WARNING` diagnostics |

## `db-migrate-show-is-dry-run`

Replace `--show` with `--dry-run` in every `db migrate` command line matched by `detection`. The result of a dry run is `{ mode: "plan", migrations }`.

## `orm-init-failures-fail-the-run`

Where a script runs `orm init` and treats exit code 4 or 5 as a scaffold that needs finishing, treat exit code 2 with the error code `CLI.INIT_INSTALL_FAILED` (install the dependencies, then run `prisma contract emit`) or `CLI.INIT_EMIT_FAILED` (fix the cause, then run `prisma contract emit`) the same way. The files already written are in the error's `meta.filesWritten`.
