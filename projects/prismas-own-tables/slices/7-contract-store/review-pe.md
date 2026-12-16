# Principal-engineer review: slice 7 spec (the contract store as a family capability, with a setting)

## Round 3: the spec as revised for round 2

I read the revised `wip/slice-7/spec.md` as if fresh and checked the new claims against the code on branch `prismas-own-tables-slice-9`. I ran nothing. The setting's name is left to the operator.

**Verdict: passes.** Every round-2 finding is resolved. Two notes below are for the build, not blockers.

| Round-2 finding | Status |
| --- | --- |
| R2-1: the CLI's `db migrate` brought the Prisma contract space up to date before `migrate` refused | Resolved. `bringPrismaContractSpaceUpToDate` takes the option and refuses at its start, which covers the call in `orm/migrate.ts` line 492. The check runs `prisma db migrate` through the command line on SQLite and asserts `prisma_signatures` does not exist. |
| R2-2: `db migrate --show` did not refuse; there is no plan mode on the client's `migrate` | Resolved. `executeMigrateShowPlan` is among the operations that refuse, and the check names `prisma db migrate --show`. |
| R2-3: "a missing snapshot refuses before any change" could not hold | Resolved. The spec now says "before it applies any of the project's migrations", with the reason. The check asserts no ledger row of the project's migrations is written. |
| R2-4: nothing made the adapter supply both store methods | Resolved. The descriptor's declaration supplies both, and a type test checks it. |
| R2-5: wrong config-loader path | Resolved (`3-tooling/config-loader/src/orm-section.ts`). |
| R2-6: the published `executeDbInit` / `executeDbUpdate` bypassed the setting | Resolved. Each applies the option itself, and a check calls them directly with `false` on PostgreSQL. |

Also confirmed: `packages/9-public/value-sets.json`, `docs/Public API Compatibility.md` and `skills/prisma-8/references/build-a-target-package.md`, which the spec now names, all exist.

### Notes for the build (not blockers)

- **`executeMigrateShowPlan` would read the setting from two places.** It already receives `config: PrismaConfig` (`ExecuteMigrateShowPlanOptions`), and the spec also gives it a `storeContracts` option. Decide which one wins, or read it only from `config`, so a program cannot pass a value that disagrees with the config it hands over.
- **No check calls the published operations directly under `true`.** The refusal is checked through the command line and the client's `bringPrismaContractSpaceUpToDate`. The direct calls to `executeDbInit` and `executeDbUpdate` are checked only with `false`. One direct call of each under `true` on SQLite, expecting `MIGRATION.CONTRACT_STORE_UNSUPPORTED`, would cover the "a program calling an operation directly gets the same behaviour" claim.

---

# Round 2 (for the record)


## Round 2 findings

I read the revised `wip/slice-7/spec.md` as if fresh, and checked it against the code again on branch `prismas-own-tables-slice-9`. I ran nothing. The setting's name is left to the operator; I don't block on it.

**Verdict: does not pass yet. Two findings remain to fix before building, both about where the refusal sits; the rest are small.** Most of round 1 is resolved: the setting now reaches the control client, the capability is read-only and declared by the adapter descriptor, the ordering is stated as the guarantee, the refusal covers every run and mode, the Prisma contract space step never stores, the warning is honest, `readContract` tells "unsupported" from "missing", and "How it is checked" now names a test for each behaviour.

### R2-1: the CLI's `db migrate` brings the Prisma contract space up to date before the client's `migrate` runs, so the refusal still comes after a change

**Evidence.** `packages/1-framework/3-tooling/cli/src/orm/migrate.ts` line 492, on the apply path, calls `client.bringPrismaContractSpaceUpToDate()` itself, then reads signatures and policies, and only later calls `client.migrate(...)` (line 619). The spec puts the refusal "at the start" of `dbInit`, `dbUpdate` and `migrate`, and `bringPrismaContractSpaceUpToDate` takes no option. So `prisma db migrate` with `true` on MySQL, SQLite or MongoDB still runs the Prisma contract space step, which moves a release candidate's tables, and then refuses. The listed check ("through the control client … `migrate` … `prisma_signatures` does not exist") calls the client's `migrate` directly, so it passes while the CLI path is wrong.

**Fix.** Give `bringPrismaContractSpaceUpToDate` the same `storeContracts` option and the same refusal at its start, which is the simplest fix: every path that changes the database then checks first. The alternative is to have the CLI check before calling it. Add a CLI-level check: `prisma db migrate` with the setting `true` against a real SQLite database refuses, and `prisma_signatures` does not exist afterwards.

### R2-2: `db migrate --show` is not one of the operations that refuse, and the client's `migrate` has no plan mode

**Evidence.** `db migrate --show` goes through `executeMigrateShowPlan` (`orm/migrate.ts` line 359), which is published (`@prisma/orm-toolchain` `./cli/control-api`) and takes the config. `MigrateOptions` has no `mode`. The spec lists only `dbInit`, `dbUpdate` and `migrate`, and its check says "`migrate` … in plan mode", which does not exist. So the dry run of `db migrate` would not refuse under `true`, contrary to the spec's own "in every mode, dry runs … included".

**Fix.** Add `executeMigrateShowPlan` to the operations that refuse. It already has the config, so it can read the setting itself, or take the option. Reword the check as "`db migrate --show`" and include it in the SQLite refusal test.

### R2-3 (low): "under `true`, a missing snapshot makes `migrate` refuse before it changes anything" cannot hold in general

**Evidence.** Which migrations a run applies, and so whether one lacks its snapshot, is known only once the path is resolved from the application's signature. On a release candidate's database that signature can be read only after the Prisma contract space step has run (reads before it report `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`), and the step runs first in the client's `migrate`.

**Fix.** Say "before it applies any of the project's migrations". The Prisma contract space step may already have run, which is harmless, because it is needed by every later release anyway. Keep the PostgreSQL test, and make it assert that no project migration ran and no ledger row was written.

### R2-4 (low): nothing makes the adapter implement both store methods when its descriptor declares the store

**Evidence.** The spec has the descriptor declare the store and the adapter implement "both optional methods on `SqlControlAdapter` … never one without the other". Two independent optional methods do not make the type checker enforce that. A descriptor that declares the store, with an adapter that lacks `readContract`, gives a family whose `hasContractStore` is true and whose `readContract` calls `undefined`.

**Fix.** Make the store one optional member that holds both methods (for example `contractStore?: { store(…); read(…) }`), so it is both or neither by type. Or add a test that every adapter whose descriptor declares the store has both methods.

### R2-5 (low): the setting's path in the config loader is wrong

**Evidence.** The spec names `packages/1-framework/1-core/config-loader/src/orm-section.ts`. The file is `packages/1-framework/3-tooling/config-loader/src/orm-section.ts`.

**Fix.** Correct the path in "What is true" item 7 and in "The framework change".

### R2-6 (low): say whether the published `executeDbInit` / `executeDbUpdate` take the option

**Evidence.** Both are published (`./cli/control-api`) and hand edges to the runner. A program that calls them directly, without the client, gets neither the stripping under `false` nor the refusal.

**Fix.** Do the stripping inside the `execute*` functions, with the option passed through from the client, and keep the refusal in the client, before the Prisma contract space step. Or state that these functions always store, and that only the client applies the setting.

### Round-1 findings, checked

| Round-1 finding | Status |
| --- | --- |
| 1. The refusal came after the Prisma contract space step | Resolved for the client's operations. Open on the CLI's `db migrate` path (R2-1). |
| 2. The setting did not reach programmatic callers | Resolved: `storeContracts` on `dbInit`, `dbUpdate` and `migrate`; the CLI fills it from the config. `db migrate --show` is still missing (R2-2). |
| 3. The capability could not be decided from a lazily created adapter | Resolved: the adapter descriptor declares it. Both-or-neither is not enforced (R2-4). |
| 4. Which runs refuse | Resolved: every mode, dry runs and runs with nothing pending; `db sign` takes no part. |
| 5. The Prisma contract space step bypassed the setting | Resolved: it never stores, and a test pins it. |
| 6. Ordering, not the transaction | Resolved: stated, with a test that a failed store leaves no ledger row. |
| 7. Out-of-repo `writeLedgerEntry` would stop storing silently | Resolved in the upgrade instructions. |
| 8. Config validation and facades | Resolved (facades include MariaDB, which has its own `defineConfig`). Path typo in R2-5. |
| 9. The unrecorded-snapshot warning | Resolved. |
| 10. `readContract` hid why | Resolved: `unsupported`, `missing`, `found`. |
| 11. Store method on the framework | Resolved: read-only. |
| 12. Checks that fail when behaviour breaks | Resolved, except that the refusal test goes through the client and so misses R2-1, and names a mode that does not exist (R2-2). |

---

# Round 1 (for the record)


Reviewed: `wip/slice-7/spec.md`, with `wip/slice-7/research.md` as evidence. I read the code the spec names on branch `prismas-own-tables-slice-9`:
- the control client (`cli/src/control-api/client.ts`, `types.ts`);
- the Prisma contract space phase (`migration/src/apply-installed-contract-space.ts`);
- the PostgreSQL runner and adapter (`recordLedgerEntries`, `writeLedgerEntry`);
- the SQL family instance (`control-instance.ts`) and adapter interface (`control-adapter.ts`);
- the capability guards (`control-capabilities.ts`);
- the config schema (`config-loader/src/orm-section.ts`) and the facades' `defineConfig`;
- `unrecorded-snapshots.ts`.

I ran nothing.

The purpose and the recorded decisions (an optional ability, a setting in the project config, on by default, unset meaning "where the family can", the CLI deciding) hold up against the code, and I do not challenge them.

**Verdict: does not pass yet.** The design is right, but the spec names the wrong place to apply the setting. Built as written:
- the `true` refusal would come after the database has already changed;
- the setting would not reach anyone who drives the control client directly.

Findings 1 to 3 must change before building; the rest are smaller.

## 1. As specified, the `true` refusal comes after the database has changed

**Evidence.** Every changing operation of the control client applies the Prisma contract space first, inside the client:
- `ControlClientImpl.dbInit` and `dbUpdate` call `this.applyPrismaContractSpace(...)` in apply mode before `executeDbInit` / `executeDbUpdate` (`client.ts` around lines 416 and 467).
- `migrate` calls it unconditionally before `executeMigrate` (around line 643).
- `orm/migrate.ts` line 492 calls `client.bringPrismaContractSpaceUpToDate()` even earlier.

The spec puts the refusal in "the command-line tool", where `executeMigrate` and friends hand edges to the runner. By then the phase has run. On the targets without the ability, which are exactly the ones that refuse (SQLite, MySQL, MariaDB, MongoDB), the phase does real work:
- it moves a release candidate's tables on first upgrade;
- it applies any later migration of the Prisma contract space.

So `storeContracts: true` on MySQL would upgrade Prisma's tables, then refuse. That breaks the spec's own promise ("refuses, before it changes anything").

**Fix.** State that the check runs before the Prisma contract space phase, in every operation that can change the database:
- `dbInit` and `dbUpdate` in apply mode, `migrate`, and `bringPrismaContractSpaceUpToDate` when the CLI calls it first;
- `dbSign`, if it is to refuse too; see finding 4.

The simplest correct place is the top of each client operation, before `applyPrismaContractSpace`, which needs the setting to reach the client (finding 2). Add a test that fails if the order is wrong: with `true` on a family without the ability, the phase's runner is never called and nothing is written. Prove it once on a real database, for example SQLite: after the refusal, `prisma_signatures` does not exist.

## 2. The control client never sees the project config, so the setting does not reach programmatic callers

**Evidence.**
- `ControlClientOptions` (`types.ts` lines 73–91) carries the family, target, adapter, driver, extensions and connection, but no config.
- `MigrateOptions`, `DbInitOptions` and `DbUpdateOptions` have no field for the setting.
- The edges that carry contracts are built below the client, in `migration-tools` (`resolve-recorded-path.ts` line 162, `plan-from-diff.ts` line 156), and handed to the runner inside `executeMigrate` / `executeDbInit` / `executeDbUpdate`.

So "the CLI hands the runner no contracts" can only be done by giving the client a way to be told. The spec's "applied in the command-line tool only" leaves anyone who drives `createControlClient` directly always storing, with no refusal. That includes tests, scripts, and any deploy tool built on the published client. They would ignore a `storeContracts: false` that is in the same `prisma.config.ts`, with no error. A team that turned storing off because its contracts are too large would find a deploy tool still writing them.

**Fix.** Make the decision an input of the client's changing operations. For example, an option `storeContracts?: boolean` on `MigrateOptions`, `DbInitOptions` and `DbUpdateOptions`, or on `ControlClientOptions`, with the same three meanings. The CLI fills it from the config.
- The client strips `destinationContractJson` from the edges it hands the runner when storing is off, and refuses when it is `true` and `hasContractStore(familyInstance)` is false.
- The decision stays in one place (the framework's tooling layer), and families still only store what they are given, as decided.
- Add the option to "Published changes" and record it in `api-breaks.json` if it changes a published type.
- Say in the config reference that programmatic callers pass it themselves.

## 3. "The SQL family has the ability only when its adapter has the store" cannot be decided the way the spec suggests

**Evidence.**
- The SQL family creates its control adapter lazily: `getControlAdapter = () => (controlAdapter ??= adapter.create(stack))` (`control-instance.ts` line 585).
- ADR 207's guards test the instance itself: `hasSchemaView` checks `'toSchemaView' in instance && typeof … === 'function'` (`control-capabilities.ts`).
- The precedent the spec cites, `holdSignatureLock?`, is checked at call time (`control-instance.ts` line 793), not when the instance is built.

So the family cannot leave out `storeContract` / `readContract` "when its adapter has none" without knowing that before the adapter exists. The obvious shortcut, always defining the methods and failing inside them, makes `hasContractStore` lie for SQLite and MySQL. Then `true` would not refuse on them, and `readContract` would throw instead of returning `undefined`.

**Fix.** Say how the family learns it at construction. Either create the adapter eagerly when building the instance (check it has no side effects that the laziness protects), or have the adapter descriptor declare the ability statically, read without creating the adapter. Add a test that `hasContractStore` is false for the SQLite and MySQL family instances and true for PostgreSQL's, built through the real descriptors.

## 4. The spec does not say which runs refuse under `true`

**Evidence.** The text says "a command that would store them refuses". Taken literally:
- A `db migrate` with nothing pending, or a run that changes only the policies (no ledger row, so no contract; runner lines 300–317), would succeed.
- The next run with a pending migration would refuse.

So a wrong setting is reported late and intermittently, often first in a production deploy. Dry runs (`db migrate --show`, `db update --dry-run`, `db init --dry-run`) and `db sign` are not mentioned.

**Fix.** Make the rule independent of the run. Under `true`, every command that can change the database refuses when the family has no contract store, whether or not this run would write a ledger row: `db init`, `db update`, `db migrate`, and their dry runs, so a preview in CI catches it before the deploy. Decide `db sign` explicitly: refusing is consistent and cheap, passing is defensible because it stores nothing. List each command and the expected result in "How it is checked".

## 5. The Prisma contract space phase hands contracts to the runner that the CLI never sees

**Evidence.**
- `applyInstalledContractSpace` builds its edges with `resolveRecordedPath` and hands `migrationEdges` straight to the runner (`apply-installed-contract-space.ts` lines 105–150).
- `resolveRecordedPath` attaches `pkg.endContractJson` when a package has one.
- Today the space's own packages evidently carry none: the QA reports show no `_prisma` row in `prisma.contract`, and research did not trace why.

So whether the phase stores contracts depends on how the target's bundled migrations are loaded, not on the setting. One change to that loading would make `false` leak contract rows for the Prisma contract space.

**Fix.** Decide and state the rule: the phase never stores contracts (strip `destinationContractJson` in `applyInstalledContractSpace`), or it follows the setting. Find out why it stores none today, and add a test that pins the chosen behaviour.

## 6. The ordering, not the transaction, is what keeps a ledger row from lacking its contract; say so for later targets

**Evidence.** On PostgreSQL the runner opens one transaction (`runner.ts` line 340) and `recordLedgerEntries` writes through `this.family.writeLedgerEntry({ driver, … })` on the same driver. So a family-level "store, then ledger row" on that driver keeps today's guarantee, as the spec says. But MySQL commits each DDL statement and its runner does not wrap the ledger write in a transaction the same way. When a later target adds the ability, only the order protects the guarantee: a failure between the two writes leaves an extra contract, which is harmless, never a ledger row without one.

**Fix.** In the new ADR and in the doc of the SQL family's ledger write, state the invariant as: the contract is written before the ledger row, on the runner's driver. That holds with or without a transaction. Add a family unit test that a failing contract write stops the ledger write. The spec lists "stores the contract before the ledger row" but not this failure case.

## 7. Out-of-repo implementations of `writeLedgerEntry` would silently stop storing

**Evidence.** The spec removes `destinationContractJson` from the target adapter's `writeLedgerEntry` entry type. A third-party SQL target that stored contracts there declares its own parameter type with the field optional. TypeScript still accepts its implementation, because extra optional properties in a method's parameter type are assignable. So it compiles, and silently receives `undefined` from then on: its contracts stop being stored with no error. The likely number of such targets is small, but the failure is invisible.

**Fix.** The extension upgrade instructions must say: the contract no longer reaches `writeLedgerEntry`; to keep storing contracts, implement the adapter's new store and read methods; otherwise remove the store code from `writeLedgerEntry`. Make the detection pattern match `destinationContractJson` in any file, not only imports.

## 8. Config validation and the facades are missing from the touch points

**Evidence.**
- The config is validated in `3-tooling/config-loader/src/orm-section.ts` (line 89: `migrations: [{ dir: …, 'module?': 'string' }, …]`). `configSchema` there rejects unknown keys. That is not `1-core/config` as the spec says.
- Users set the config through each facade's `defineConfig`, whose options declare `migrations?: { dir?: string }` in `postgres/9-facade/src/config/define-config.ts` line 60, and likewise in SQLite, MySQL and MongoDB. Each spreads `options.migrations` into the framework config (postgres line 161).

If the setting is added only to `config-types.ts`, users of the facades cannot write it without a type error.

**Fix.** Add `orm-section.ts` (an arktype `'storeContracts?': 'boolean'`) and the four facades' `defineConfig` option types to the touch points and published changes. Test that `storeContracts: 'yes'` is rejected with the config error naming the path, and that each facade passes the value through.

## 9. The unrecorded-snapshot warning becomes wrong under `false`

**Evidence.** `unrecordedSnapshotsOnPath` (`unrecorded-snapshots.ts` line 24) checks every edge without `destinationContractJson`, and the warning says "the database records no contract for it".
- If the CLI strips contracts before this check, every unreadable snapshot is reported against a run that was never going to record one.
- If it strips after, the warning still says the database records no contract, which with `false`, or on a family without the store, is true of every migration, not a fault.

**Fix.** Report it only when storing is on and the family has the store, and say so in the spec. The CLI already warns on SQLite and MySQL today, so this also corrects existing wording.

## 10. `readContract` returning `undefined` for "no ability" hides what slice 10 needs

**Evidence.** Slice 10 has Studio and the Console "explaining a database that stores no contracts". If `readContract` returns `undefined` both when the family cannot store and when this hash has none, those callers cannot tell "this target never stores" from "this migration's contract is missing".

**Fix.** Either expose the ability separately on the client (for example `storesContracts(): boolean`), or return a result that distinguishes the two cases. Decide now, since the method is published at 8.0.

## 11. The framework store method has no framework caller

**Evidence.** The spec gives `ContractStoreCapable` a store method and a read method. The only writer is the SQL family's own ledger write, which calls its adapter directly. The client exposes only `readContract`. A future MongoDB store would also be written by its own runner's ledger write. So the framework store method would be a published method, fixed for Prisma 8, that nothing in the framework calls. It also lets a caller store a contract outside any ledger write.

**Fix.** Make the framework ability read-only (`readContract`, plus the guard). Keep storing inside each family's ledger write, which is where the ordering guarantee lives. If the operator wants the write on the framework interface, record why in the ADR.

## 12. "How it is checked" would not catch the failures above

As listed, every check is a unit test of a piece in isolation, plus adapter tests. Add:
- **Order:** under `true` with no ability, the Prisma contract space phase never runs and nothing is written (findings 1, 4). Test once through the client against a real SQLite database.
- **Programmatic callers:** a control client used directly with storing off writes no `prisma.contract` row on PostgreSQL. This must be an integration test through the client, not the adapter, since the decision is above the adapter (finding 2).
- **Honest guard:** `hasContractStore` on family instances built from the real SQLite, MySQL and PostgreSQL descriptors (finding 3).
- **Every command:** each command and dry run under `true` without the ability, and `db sign` (finding 4).
- **The phase:** it stores no contract for the `_prisma` space, or follows the setting (finding 5).
- **Failure between writes:** a failing contract write stops the ledger row (finding 6).
- **Config:** validation and facade pass-through (finding 8).
- **Warning:** the unrecorded-snapshot warning is silent under `false` (finding 9).

Each of these fails if the behaviour it names breaks; the listed unit tests can all pass with findings 1 to 3 present.

## What holds

- The decisions and their reasons match the code. Today one target can store contracts. No CLI command reads the table. Policies, which protect data, belong in the database config, and this setting does not.
- Upgrade from the release candidates is unaffected. Their `prisma_contract.contract` rows are carried over by the existing schema rename, and no migration of the Prisma contract space changes.
- MongoDB's runner path is unaffected while MongoDB lacks the ability. Its `writeLedgerEntries` takes no contract, so `false` and unset behave as today, and `true` refuses, once finding 1 puts the check first.
- PostgreSQL keeps its one-transaction behaviour if the family's ledger write uses the runner's driver, as the runner already passes it.
