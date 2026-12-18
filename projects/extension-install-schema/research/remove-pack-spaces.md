# Research: removing the contract spaces of the pgvector, PostGIS and citext packs

Read in full: ADR 312 and ADR 321. Read in part: ADR 212 (cross-space ordering), the subsystem doc "6. Ecosystem Extensions & Packs", `docs/glossary.md` "Extension", `upgrade-instructions/README.md`, `docs/Public API Compatibility.md`, `.agents/rules/contract-space-package-layout.mdc`. All paths are relative to the worktree root.

## 1. Blast radius in the three packages

### Facts

Files that exist only for the contract space, per package:

- `src/contract.ts`, `src/contract.json`, `src/contract.d.ts`, `src/contract-types.ts` (the last is only the `#contract-types` import target of `contract.d.ts`; `package.json` `imports` maps it, e.g. `packages/3-extensions/pgvector/package.json:75-77`).
- `src/core/contract-space-constants.ts`. It is imported only by `src/contract.ts`, `src/exports/control.ts` and `test/descriptor.test.ts` (pgvector and PostGIS; grep over each package's `src` and `test`).
- `prisma.config.ts`. It is the only user of the devDependencies `@internal/cli`, `@prisma/cli-engine` and `@internal/sql-contract-ts` in all three packages (grep over `src`, `test`, `prisma.config.ts`).
- `migrations/`: 22 files in pgvector, 22 in PostGIS, 14 in citext (five, five and three migrations, plus `refs/head.json` and snapshots).
- The `build:contract-space` script (`pgvector/package.json:9`, `postgis/package.json:9`, `citext/package.json:9`).
- In `src/exports/control.ts`, the JSON imports, the `contractSpaceFromJson(...)` call and the `contractSpace:` field (pgvector `control.ts:33-83`, `102-138`, `143`). `@internal/migration-tools` is used in `src` only for that call; pgvector also uses it in `test/migrations/vector-list-default.integration.test.ts`.
- Tests that read the space: `citext/test/contract-space.test.ts`, and `pgvector/test/descriptor.test.ts`, `postgis/test/descriptor.test.ts` (which import the constants). Eleven pgvector test files, two PostGIS and four citext match "contract.json/contractSpace/migrations/" in a grep, but some of these, such as `test/contract-json.ts`, are test-fixture helpers, not the pack's space.

What stays: the codec control hooks (`pgvector/src/exports/control.ts:98-100`, `144-152`, the zero-vector identity value) live on `types.codecTypes.controlPlaneHooks`, not on the space.

Repo tooling tied to the spaces: `scripts/regen-extension-migrations.mjs` (`pnpm migrations:regen`, `package.json:66`) regenerates migrations for every `packages/3-extensions/*` with a `migrations/` tree (script header, lines 1-40). Supabase has no `migrations/` (file list), so after removal the script has nothing to do. `fixtures:emit` (`package.json:68`) runs `build:contract-space` across `packages/3-extensions/*` with `--if-present`.

Public surface:

- The internal packages are `"private": true` (`pgvector/package.json:3`). The published shells are `packages/9-public/@prisma/orm-extension-pgvector`, `orm-extension-postgis`, and `orm-postgres-contrib` (`./citext/*` entrypoints, `orm-postgres-contrib/package.json:44-48`). Shells publish `dist` only (`orm-extension-pgvector/package.json:11-13`) and build with `defineShellConfig` (`tsdown.config.ts:1-3`).
- `api.txt` records the control export as `const pgvectorExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'>` (`orm-extension-pgvector/api.txt:41-42`). `contractSpace` is optional on that type (subsystem doc "6. Ecosystem…", section "The descriptor's `contractSpace` field": `readonly contractSpace?: …`). So removing the field changes no `api.txt` line and no `value` check, which compares the export's type (`docs/Public API Compatibility.md:90`).
- `api-breaks.json` of the three shells holds rc.25 entries unrelated to spaces. `re-export-exceptions.json` names none of the three. `value-sets.json:10` names the pgvector shell for an unrelated set.
- The published tarball does change: the bundled `dist/control.mjs` no longer carries the contract and migration JSON. No package export is removed.

## 2. Supabase and CipherStash

Facts:

- Supabase's contract (`packages/3-extensions/supabase/src/contract/contract.json`) has namespaces `auth` (native enums, RLS, tables, value sets), `public` (empty), `storage` (same kinds as `auth`) and `unbound` (roles `anon`, `authenticated`, `service_role`). It declares no `extension` entry and no `storage.types`. Its space has no migrations and a head with no invariants (`supabase/src/pack/index.ts:16-17`). It is not affected by the design.
- CipherStash is not in this repository (no tracked file path contains it). The subsystem doc says its current integration, `@cipherstash/stack-prisma` (EQL v3), "declares no contract and uses no hook" ("6. Ecosystem Extensions & Packs.md", line 294). ADR 312's consequence that CipherStash keeps migrations and invariants describes EQL v2. Not affected.
- ParadeDB is a third-party pack today (section 6). ADR 312 decision 5 and the rc.23 upgrade instructions say it declares `pg_search` in the unbound namespace. So at least one pack outside the repo declares a PostgreSQL extension.

## 3. Checks that exist because packs declare extensions

| Check | Where | What it does | If no pack declares an extension |
| --- | --- | --- | --- |
| `assertPackEntitiesDeclaredOnce` | `packages/2-sql-family/9-family/src/core/control-instance.ts:477-514`, called at `:560` | At config load, refuses a pack entity of a kind whose name is unique across the database (today only `extension`) outside `unbound`, and refuses two packs declaring one. | It never fires for first-party packs. It still guards third-party packs such as ParadeDB. |
| `extensionsDeclaredByPacks` | `packages/3-targets/postgres/1-target/src/core/migrations/planner.ts:1222-1249`, called at `:296-299` | At plan time, refuses an app extension in a named namespace when another space declares it in `unbound`. | Same: inert for first-party packs, live for third-party ones. |
| `retainUnownedExtras`, extension branch | `planner.ts:1204-1214` | Stops the plan dropping an extension that a sibling space declares. The rest of the function (`:1215-1218`) handles tables and is needed for Supabase. | Extension branch inert for first-party packs. Keep the table branch. |
| `PSL_ENTITY_DECLARED_IN_MANY_NAMESPACES` | `packages/2-sql-family/2-authoring/contract-psl/src/interpreter.ts:2711-2722` | Refuses one extension declared in two namespaces of the application's own contract. | Unrelated to packs. It becomes more important, because every extension is now the app's. Keep. |
| `PSL_ENTITY_DECLARED_BY_PACK` | `interpreter.ts:2723-2737` | Refuses an app declaration of an extension that a composed pack declares. | Inert for first-party packs, live for third-party ones. |
| Prisma 7 reader `declaredByPack` | `packages/2-sql-family/2-authoring/contract-prisma7/src/extensions.ts:131`, wired at `interpreter.ts:473-478` | Skips a listed extension that a pack declares. | Always false for first-party packs, so the reader writes `extension vector {}` itself. That is the design. |
| Prisma 7 reader `PRISMA7_EXTENSION_PACK_MISSING` for a listed extension | `extensions.ts:132-143`, mapping in `packages/3-targets/postgres/1-target/src/core/prisma7-binding.ts:96-116` | Refuses `extensions = [vector]` when the pgvector pack is not composed. | Must change. Without a space the pack is needed only for columns of its type, and the native-type path already checks that (`contract-prisma7/src/interpreter.ts:1414-1433`). A listed extension with no such column should become an app declaration. |
| `contract infer` skipping pack extensions | `control-instance.ts:675-686` builds `describedContracts`; `packages/3-targets/postgres/1-target/src/core/psl-infer/infer-psl-contract.ts:268-306` skips extensions a pack declares | Infer leaves a pack's extension to the pack. | Becomes empty for first-party packs, so infer writes `extension vector {}` in the schema it is installed in, which is what the design wants. `describedContracts` also drives cross-space foreign keys (`infer-foreign-keys.ts`), so the plumbing stays. |

Recommendation for the table: the decision depends on one question the design must answer. Is the rule "first-party packs carry no space", or "no pack may declare a database extension"? Under the first, keep every check as it is: they are generic over "entity kinds named once" and protect ParadeDB users. Under the second, replace `assertPackEntitiesDeclaredOnce`'s two refusals with one ("a pack does not declare an extension; the application declares it") and delete `extensionsDeclaredByPacks`, the extension branch of `retainUnownedExtras`, `PSL_ENTITY_DECLARED_BY_PACK`, `declaredByPack` and the infer skip. In both cases change the Prisma 7 reader's pack-missing refusal for listed extensions.

## 4. Search-path verification, named namespaces, ordering and column DDL

Facts:

- An extension in `unbound` gets location `searchPath`; it matches an installed extension whose schema is on the connection's search path (`packages/3-targets/postgres/1-target/src/core/schema-ir/postgres-extension-schema-node.ts:104-106`, `152-154`). The adapter reads the search path with `current_schemas(true)` (`packages/3-targets/postgres/2-adapter/src/core/control-adapter.ts:939-949`) and attaches it to each installed extension node (`:930-935`).
- An application may already declare `namespace unbound { extension vector {} }` (ADR 321 decision 1; tests in `packages/3-targets/postgres/1-target/test/psl-extension-authoring.test.ts:143-180` and `packages/3-targets/postgres/2-adapter/test/migrations/extension-lifecycle.integration.test.ts:269` onwards).
- A named-namespace extension is created with `CREATE EXTENSION IF NOT EXISTS "x" WITH SCHEMA "s"`, and an unbound one without `WITH SCHEMA` (`packages/3-targets/postgres/1-target/src/core/migrations/operations/dependencies.ts:36-41`). Verification compares the installed schema with the declared one exactly (`postgres-extension-schema-node.ts:107-108`).
- Ordering within one migration: `createSchema`, `createExtension` and `setExtensionSchema` are in the `dep` bucket (`packages/3-targets/postgres/1-target/src/core/migrations/issue-planner.ts:173-179`), ranked schema 0, extension 1, others 2 (`:272-282`), and the `dep` bucket comes before tables (`:1254-1262`). So `CREATE SCHEMA extensions`, then `CREATE EXTENSION … WITH SCHEMA extensions`, then `CREATE TABLE`.
- Column DDL: `columnTypeSql` renders through `renderSqlTypeName` (`column-ddl-rendering.ts:66-87`), which writes the data type's text. pgvector's texts are `vector` and `vector({length})` (`packages/3-extensions/pgvector/src/core/data-types.ts:101-102`), citext's is `citext` (`citext/src/core/data-types.ts:9`). No schema qualifier.

Recommendation: keep the unbound verification. ADR 321's argument ("What a pack's contract depends on") was about the columns, not the pack: unqualified `vector` resolves through the search path. That still holds when the application declares the extension. It also matters for the named-namespace case. See the risks below.

## 5. Other references

Facts (counts of tracked files):

- Pinned pack spaces in examples: `examples/prisma-8-demo/migrations/pgvector/` (11 files), `examples/prisma-8-postgis-demo/migrations/postgis/` (11), `examples/prisma7-adoption/migrations/citext/` (8). Their configs compose the packs (`prisma.config.ts` of each). `examples/prisma7-adoption/prisma/schema.prisma:9` lists `extensions = [citext]`. `examples/prisma-8-postgis-demo/test/utils/test-database.ts` names the space.
- Upgrade-instruction test fixtures with pinned pack spaces: `test/integration/test/upgrade-instructions/{data-type-in-contract,expand-type-aliases,unbound-namespace-id,contract-hash-inputs}/fixtures/…` (about 50 files). These test published scripts for past releases.
- 51 files under `test/integration`, `test/e2e` and `examples` compose a pack's control descriptor. 16 of them run `db init`, `db update`, `migrate` or `db sign`; 6 create the extension by hand. Those 16 rely on the space to install the extension and will need the app contract to declare it. `test/integration/test/cli.db-sign-spaces.e2e.test.ts` and `extension-pgvector-scenario-a.e2e.integration.test.ts` test the pack spaces directly.
- Framework CLI and migration tests: 12 files in `packages/1-framework` use the names `pgvector` or `pgvector:install-vector-v1` as synthetic fixture strings (for example `cli/test/orm/db-sign.missing-invariants.test.ts`). The framework cannot import extension packs, so these are not tied to the real packs.
- Docs that describe the packs' spaces: the pack READMEs (`pgvector/README.md:30-33`, `citext/README.md:15`, `postgis/README.md:5,12,67`); the glossary "Extension" entry (`docs/glossary.md:38`: "The citext extension's contract declares the `citext` database extension, so the planner creates it"); subsystem doc 6, which presents pgvector as the canonical contract-space example (section "Authoring a contract space extension"); `.agents/rules/contract-space-package-layout.mdc:43-44`, which cite pgvector's `src/contract.ts`; ADRs 212, 312 and 321 (decision 5 of 312 and the whole of 321 describe packs declaring extensions); `docs/reference/error-reference.md` (`CONTRACT.PACK_CONTRIBUTION_INVALID` at 676, `PSL_ENTITY_DECLARED_BY_PACK` at 1276). About 45 docs files mention the packs with contract spaces or extension installs; most are historical ADRs and release notes.
- Skills: `skills/prisma-8/references/contract.md:95-99` explains contract spaces and composing packs. I found no current skill text that shows how to declare `extension x {}` in an application contract; only upgrade guides do (`skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/instructions.md`).
- Upgrade-instructions convention (`upgrade-instructions/README.md:5-20`): a PR adds `upgrade-instructions/pending/<descriptive-name>/<app|extension>/instructions.md` with YAML `changes[]` (id, summary, optional `detection`) and prose. Changes to `packages/3-extensions/` require an `extension` declaration; changes to `examples/` require an `app` declaration. Prose names only published `@prisma/orm-*` packages (`:42`). The authoring procedure is the `record-upgrade-instructions` skill.

## 6. ParadeDB

Facts: `packages/9-public/removed-packages.json:2-6` records `@prisma/orm-extension-paradedb`, last released in this repo at `8.0.0-rc.25`, "maintained in its own repository, prisma/orm-extension-paradedb". `docs/oss/releasing.md:220` says it is not published from here. ADR 312 decision 5 and ADR 321 ("its functions and casts name the schema `pdb`") describe it declaring `pg_search` in its contract. The rc.23 upgrade guide lists it with the other three packs. `packages/3-targets/postgres/2-adapter/src/core/reported-sql-type.ts:27` and the pending fragment `type-text-names-its-schema` mention ParadeDB's `pdb.vector` type. The Prisma 7 binding's pack map has no ParadeDB entry (`prisma7-binding.ts:99-115`).

## 7. Existing databases' signature rows

Facts:

- The rc.22 and rc.23 guides told users to run `prisma db migrate` to move each pack's space to its new head (`upgrade-instructions/releases/8.0.0-rc.21-to-8.0.0-rc.22/sources/extension-packs-declare-extensions/app/instructions.md`; `…/8.0.0-rc.22-to-8.0.0-rc.23/sources/pack-extensions-on-search-path/app/instructions.md`). So release-candidate databases have signature rows for `pgvector`, `postgis`, `citext` (and `paradedb`).
- No release note or upgrade guide says what happens to those rows if a space goes away. Search of `docs/releases`, `upgrade-instructions` and `skills/prisma-8` for orphan or pack-removal guidance found nothing relevant.
- The code's behaviour today: a row for a space that is not composed is an orphan. `db-run.ts:873-911` refuses with `MIGRATION.CONTRACT_SPACE_VIOLATION` (`kind: 'orphanSignature'`), and its fix text says to re-declare the extension or "remove the orphan signature row(s)". `verify-contract-spaces.ts:245` reports a leftover `migrations/<space>/` directory, and `:255` an orphan row ("manually delete the row"). The only built-in exemption is the Prisma contract space (`isPrismaContractSpace`, `packages/1-framework/1-core/framework-components/src/control/control-spaces.ts:30`, used at `db-run.ts:888`).
- Cross-space apply order is extension spaces alphabetically, then the app (ADR 212, line 235). Path finding is breadth-first over the migration graph (`packages/1-framework/3-tooling/migration/src/migration-graph.ts:106-114`).

## Recommendation

Delete, in each of the three packages: `src/contract.{ts,json,d.ts}`, `src/contract-types.ts` and its `imports` entry, `src/core/contract-space-constants.ts` (move anything a test still needs into the test), `prisma.config.ts`, `migrations/`, the `build:contract-space` script, the devDependencies only `prisma.config.ts` uses, `@internal/migration-tools` where only the space used it, and the space wiring in `src/exports/control.ts`. Also delete `citext/test/contract-space.test.ts` and the space parts of the descriptor tests, and retire `scripts/regen-extension-migrations.mjs` and its `fixtures:emit` step if no pack in the repo has migrations left. No `api.txt` or `api-breaks.json` change is expected, but run the API check in CI to confirm.

Keep: the codec control hooks; `PSL_ENTITY_DECLARED_IN_MANY_NAMESPACES`; the unbound-namespace search-path verification; `describedContracts`; the table branch of `retainUnownedExtras`. Keep the pack-related extension checks too, unless the design forbids every pack from declaring an extension (section 3).

Change: the Prisma 7 reader's refusal of a listed extension whose pack is not composed; the glossary entry, the three READMEs, subsystem doc 6 and the layout rule (they need a new worked example of a contract space, and Supabase has no migrations); ADR 312 decision 5 and ADR 321, updated in place; the skill, which needs to teach declaring `extension vector {}`; the examples, which need the extension declared in the app contract and their `migrations/<pack>/` directories removed; the 16 integration tests that relied on the space; and a pending `app` and `extension` fragment.

Risks I found:

1. **Every release-candidate database gets orphan signature rows.** Each composes the pack, so `db migrate` and `db verify` will refuse on rows for `pgvector`, `postgis` and `citext`, and the leftover `migrations/<pack>/` directories are reported too. The current fix text tells the user to delete rows by hand. The design needs a mechanism here; the proposed "removing an extension moves its space to the empty contract" is one. Note that `isPrismaContractSpace` is today's only exemption.
2. **Replaying an existing application history on a fresh database breaks.** Today the pack space creates the extension before any app migration runs. After the change, the extension is created only by the app's newest migration. A breadth-first replay from the empty contract runs the older app migration that creates a `vector` column first, and PostgreSQL fails with "type vector does not exist". This hits CI, new developer machines and preview databases, not existing ones. It needs an answer, for example a guide step that adds the declaration to the first migration or plans a migration from the empty contract straight to the head.
3. **A named namespace does not guarantee the columns work.** `namespace extensions { extension vector {} }` creates and verifies the extension in `extensions`, but the column DDL writes `vector` unqualified. If `extensions` is not on the search path (true on default self-hosted PostgreSQL; Supabase puts it there, per ADR 321), `CREATE TABLE` fails. Verification will not warn. This is the argument ADR 321 made for the unbound namespace, and it applies to application declarations too.
4. **The Prisma 7 reader puts an unqualified listed extension in the default namespace (`public`)** (`extensions.ts:130`). Today the pack's unbound declaration accepts a Supabase database with `vector` in `extensions`. After the change the reader's `extension vector {}` in `public` fails verification there. Consider having the reader write `unbound` when the Prisma 7 entry names no schema.
5. **Third-party packs (ParadeDB) keep declaring extensions** unless the design says otherwise. Whichever rule is chosen, ParadeDB in its own repository needs the same change, and its users meet risks 1 and 2.
6. **Declaring a named namespace makes the application's contract describe that schema.** I did not check what strict verification or a later removal of the namespace (`dropSchema` is a planner bucket, `issue-planner.ts:197-198`) would do to Supabase's `extensions` schema, which holds many objects Prisma does not describe. This should be checked before the guide recommends that form.
