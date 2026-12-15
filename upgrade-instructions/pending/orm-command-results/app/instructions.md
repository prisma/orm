---
changes:
  - id: orm-json-results-renamed
    summary: |
      The `--json` result of every Prisma ORM command now uses one name per concept, carries no `ok`, `summary`, `timings` or `null`, and reports warnings in the envelope's `diagnostics`. Code that reads a field of a command's `result` must read the new names.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - '\b(?:fromContract|toContract|migrationsApplied|migrationsTotal|plannerWarnings|tieBreakReasons|nextSteps|plannedAdvanceRef|signatureHash|pendingPlaceholders|emittedExtensionDirs)\b'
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
  - id: db-sign-unsigned-space-fails-the-run
    summary: |
      When `db sign` leaves a contract space unsigned, it now fails: `ok: false`, exit code 2, and the error `MIGRATION.SIGN_SPACES_NOT_SIGNED`, whose `meta.spaces` says how every space ended. It exited 4 with `ok: true` before. The other spaces are still signed.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,sh,bash,yml,yaml}"
      matches:
        - 'db sign'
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
- A contract space is `spaceId`, never `space`, in results and in the `meta` of the diagnostics the ORM's commands build. Errors raised by the framework and the migration runner still name it `space` in their `meta`: `CONTRACT.SIGNATURE_READ_FAILED`, `CONTRACT.SIGNATURE_ROW_CORRUPT` and the runner's `MIGRATION.CONCURRENT_CHANGE`. Read `space` there.
- The database target is `target: { familyId, id }`.
- A contract's hashes are `contract: { storageHash, profileHash }` and a signature is `signature: { storageHash, profileHash }`, in every command.
- A path is named as a path (`path`, `baselinePath`, `placeholderPaths`, `sourcePaths`), never `dir`.
- Each preview statement is `{ body, language }`: `text` is `body`.
- Warnings that were fields of the result (`warnings`, `warning`, `plannerWarnings`) or message lines are diagnostics in the envelope's `diagnostics`, each with a `code`. A planner warning is `MIGRATION.PLANNER_WARNING`, with its `kind`, `refusedOperationClass`, `refusedStatement` and `leaveOut` in `meta`.
- The text of each applied statement (`appliedStatements[].description`) and of each schema issue explanation (`explanation.text`) is gone; the data beside it stays. `appliedStatements[].verb` is gone too: it always equalled `statement.kind`, so read that.
- A planner warning's `meta.refusedStatement` and `meta.leaveOut` write statements as `appliedStatements` does: `fromCoordinate`, `toCoordinate` and `coordinate` in place of `from`, `to`, `field` and `model`.
- In the `meta` of the errors and diagnostics the ORM's commands raise, a ref is `ref: { name }` (with `hash` where the error names the ref's contract), a contract space is `spaceId` and a signature is `signature: { storageHash }`:
  - `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: `signatureHash` is `signature.storageHash`.
  - `MIGRATION.POLICY_MISMATCH`, `MIGRATION.MISSING_INVARIANTS`, and `MIGRATION.HASH_NOT_IN_GRAPH` from `migration new` on an empty graph: `refName` (or a `ref` string) is `ref.name`.
  - `CLI.INVALID_ARGUMENTS` from `db update` when its ref names another contract: `refName` and `refHash` are `ref.name` and `ref.hash`.
  - `MIGRATION.CONCURRENT_CHANGE` from `db sign` when the database's policies moved: `space` is `spaceId`. The runner's own `MIGRATION.CONCURRENT_CHANGE` still says `space`.
  - `MIGRATION.AMBIGUOUS_MIGRATION_REF`: `ref`, the migration reference as given, is `reference`.

Per command:

| Command | Before | Now |
| --- | --- | --- |
| `migration list` | `spaces[].space`, `spaces[].migrations[].{name, hash, fromContract, toContract}` | `spaces[].spaceId`, `spaces[].migrations[].{dirName, migrationHash, from, to}` |
| `migration status` | `spaces[].space`; `currentContract: null`; `migrations[].status: null`; `diagnostics` in the result | `spaces[].spaceId`; `currentContract` left out; `status` left out; findings only in the envelope's `diagnostics`. Each space gains `origin` (where the status starts: `signed`, `unsigned`, `signature-not-in-graph`, `given` for `--from`, or `unknown`) and `state` (where it stands against its target: `up-to-date`, `pending` or `no-path`; left out when `origin` is `unknown`). An unsigned database with migrations to run is `origin: unsigned, state: pending`. Read them where the summary sentence was read |
| `migration log` | `records[].{space, name, hash, fromContract, toContract}` | `records[].{spaceId, dirName, migrationHash, from, to}` |
| `migration graph` | `spaces[].space`, `contracts[].hash`, `migrations[].{name, hash, fromContract, toContract}` | `spaces[].spaceId`, `contracts[].storageHash`, `migrations[].{dirName, migrationHash, from, to}` |
| `migration show` | `migration.{space, name, hash, fromContract, toContract}` | `migration.{spaceId, dirName, migrationHash, from, to}` |
| `migration check` | `ok`, `failures[].{space, code, where, why, nextActions}` | `outcome`: `passed` or `failed`. Each failure is an `error` diagnostic: `code`, `where.path`, `why`, `nextActions` and `meta.spaceId` |
| `migration plan` | `from: null`, `warnings`, `plannerWarnings`, `dir`, `baselineDir`, `placeholderDirs`, `pendingPlaceholders`, `emittedExtensionDirs`; `appliedStatements[].statement.{from, to, field, model}`; `preview.statements[].text` | `from` left out; warnings as diagnostics (`MIGRATION.PLAN_ORIGIN_FORKS` with `meta.ref` and `meta.outgoingTo`, `MIGRATION.PLANNER_WARNING`); `path`, `baselinePath`, `placeholderPaths` (present exactly when `pendingPlaceholders` was `true`), `emittedExtensionMigrations`; a rename's `fromCoordinate` and `toCoordinate`, a convert's or backfill's `coordinate`; `preview.statements[].body` |
| `migration new` | `from: null`, `dir` | `from` left out; `path` |
| `migration show` | `migration.preview.statements[].text` | `migration.preview.statements[].body` |
| `migration ref list` | `refs: { <name>: { hash, invariants, policies } }` | `refs: [{ name, hash, invariants, policies }]`, sorted by name |
| `migration ref set` | `ref: "<name>"`, `hash`, `invariants`, `policies` | `ref: { name, hash, invariants, policies }` |
| `migration ref delete` | `ref: "<name>"`, `deleted: true` | `ref: { name }` |
| `migration ref policy set`, `show`, `delete` | `ref: "<name>"`; every setting in `policies` with `null` where undeclared; `changes[].before`/`after: null` | `ref: { name }`; an undeclared setting is left out of `policies`; `before`/`after` left out; `show` has no `changes` |
| `db init`, `db update` | `plan.targetId`; `plan.destination.{storageHash, profileHash}`, `plan.operations`, `plan.preview` (with `statements[].text`); `advancedRef: null`, `plannedAdvanceRef`; `plannerWarnings`; `appliedStatements[].statement.{from, to, field, model}`; `dataLoss[].text`, `accessChanges[].text`, `answeredBy.text` | `target: { familyId, id }`; `to` (the destination's storage hash), `operations`, `preview` (with `statements[].body`); `plan.destination.profileHash` is gone, read `signature.profileHash` after an apply; one `advancedRef`, read with `mode` (`plan`: the ref an apply would advance), left out when none moves; planner warnings as diagnostics; `fromCoordinate`, `toCoordinate`, `coordinate`; `argument` in place of each `text` |
| `db migrate` | `migrationsApplied`, `migrationsTotal`, `applied[]`; `signatureHash`; `pathDecision.{fromHash, toHash, refName, tieBreakReasons}`, `selectedPath[].invariants`; `--show` returned `{ migrations }` | `mode` (`plan` or `apply`), and in both modes `migrations[]` (each with `operationsExecuted` in `apply`), `perSpace`, `pathDecision` and `advancedRef`; `signature: { storageHash }`; `pathDecision.{from, to, ref: { name }}`, `selectedPath[].providedInvariants`. `tieBreakReasons` is dropped with no replacement: the reasons were sentences, and no data stands in for them yet. Count with `migrations.length` |
| `db verify` | `ok`; two shapes (the schema-only shape under `--schema-only` and on schema drift); `target.{expected, actual}`; `schema.{summary, strict, warnings}`; `meta` | One shape: `mode`, `outcome` (`match`, `signature-mismatch` or `schema-drift`), `contract`, `target: { familyId, id }`, `signature: { storageHash, profileHash }`, `schemaVerification`, and when the schema was checked `strict`, `spaces[].{spaceId, issues, warnings}` and `unclaimed`. The schema-only shape's `code` is gone: read the code of the diagnostic. Exit code 4 is unchanged |
| `db sign` | `ok`, `spaces[].{space, status, schema, reason, expected, found}`, `advancedRefs[].space` | On success, `spaces[].{spaceId, outcome, contract, previous}`, `outcome` being `created`, `updated` or `unchanged`, and `advancedRefs[].spaceId`. A run that leaves a space unsigned fails (see below); its error's `meta.spaces` carries every space, with `missingInvariants`, `issues`, and for a conflict `reason`, `expected` and `found`, each signature with `storageHash` and `profileHash` |
| `db schema` | `meta.dbUrl` | gone |
| `contract emit` | `storageHash`, `executionHash`, `profileHash`; `outDir`, `rewrittenSnapshot.dir` | `contract: { storageHash, executionHash, profileHash }`; `outDir` gone, read the directory of `files.json`; `rewrittenSnapshot.path` |
| `contract print`, `contract infer` | `meta.dbUrl` | gone |
| `contract print` | `source` | `sourcePaths` |
| `orm init` | `target`, `package`; `prisma7: null`; `configRenamedTo: null`; `nextSteps`; `warnings` | `targetPackage: { name, shortName }`, `shortName` only for a listed package; `prisma7` and `configRenamedTo` left out; next steps in the envelope's `nextActions`; warnings as `CLI.INIT_WARNING` diagnostics |

## `db-migrate-show-is-dry-run`

Replace `--show` with `--dry-run` in every `db migrate` command line matched by `detection`. The result of a dry run has `mode: "plan"` and reports what an apply would do: `migrations`, `perSpace`, `pathDecision` and `advancedRef`.

## `orm-init-failures-fail-the-run`

Where a script runs `orm init` and treats exit code 4 or 5 as a scaffold that needs finishing, treat exit code 2 with the error code `CLI.INIT_INSTALL_FAILED` (install the dependencies, then run `prisma contract emit`) or `CLI.INIT_EMIT_FAILED` (fix the cause, then run `prisma contract emit`) the same way. What init already changed is in the error's `meta`: `filesWritten`, `filesDeleted`, `filesRenamed` (such as `prisma.config.ts` moved to `prisma7.config.ts`), and after an install `packagesInstalled`.

## `db-sign-unsigned-space-fails-the-run`

Where a script runs `db sign` and treats exit code 4 as "some spaces were not signed", treat exit code 2 with the error code `MIGRATION.SIGN_SPACES_NOT_SIGNED` the same way. Read how each space ended from the error's `meta.spaces` (each with `spaceId` and `outcome`), and the refs it advanced from `meta.advancedRefs`. Each unsigned space's finding is still a diagnostic in the envelope's `diagnostics`.
