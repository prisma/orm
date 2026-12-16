# Architect review: slice 7 spec, storing contracts as an optional family ability with a project setting

Reviewed: `wip/slice-7/spec.md`, with `wip/slice-7/research.md` as evidence, on branch `prismas-own-tables-slice-9`.

Read for this review: ADR 207 (family-instance capability views), ADR 185 (SPI types live at the lowest consuming layer), ADR 339, ADR 021 and ADR 240; the pattern entries for capability gating, adapter SPI and SPI at the lowest consuming layer; the glossary; the Migration System subsystem doc; `framework-components/src/control/control-capabilities.ts`; `SqlControlAdapter` and `SqlControlAdapterDescriptor` (`packages/2-sql-family/9-family/src/core/control-adapter.ts`); `createSqlFamilyInstance` (`packages/2-sql-family/9-family/src/core/control-instance.ts`), including how it uses `holdSignatureLock?` and the descriptor hooks; `ControlClient` and its option types (`packages/1-framework/3-tooling/cli/src/control-api/types.ts`); the config type (`packages/1-framework/1-core/config/src/config-types.ts`); the unrecorded-snapshot warning (`cli/src/orm/db/unrecorded-snapshots.ts`); the error reference; the published `api.txt` lists.

## Round 2: the revised spec

Read the revised `wip/slice-7/spec.md` as if fresh, and checked the code it now names.

### Verdict

**It passes.** Every round 1 finding is resolved (table below). Three small corrections remain, listed under "Remaining". None changes the design or needs another review round; the implementer can make them while writing the spec into the project. The setting's name is open for the operator, and the proposal, `db.storeContracts`, reads correctly: it sits in the section that describes the database the commands change, and it no longer reads as storing contracts in the migrations directory.

### Round 1 findings

| Finding | Status | Where in the revised spec |
| --- | --- | --- |
| 1. A store method the framework never calls | Resolved | Item 1: `ContractStoreCapable` has only `readContract`. A family with the capability promises to store every contract its runner is handed, before that migration's ledger row. Alternatives record why there is no store method. |
| 2. The family cannot decide at build time | Resolved | Item 2: the adapter descriptor declares the store, and the adapter implements both methods or neither. `SqlControlFamilyInstance.readContract` is optional, and the new ADR records that the capability is absent rather than throwing (item 9). Remaining R2-2 asks for the check that the two agree. |
| 3. Where and when the refusal happens | Resolved | Item 4: at the start of `dbInit`, `dbUpdate` and `migrate`, before the Prisma contract space step, in every mode, including runs with nothing pending. `db sign` takes no part. Checked against real SQLite, by `prisma_signatures` not existing afterwards. |
| 4. The unrecorded-snapshot warning | Resolved | Item 5: it fires only when contracts are being stored. Under `true`, a missing snapshot refuses before any change (item 4), with tests. |
| 5. Programs using the control client | Resolved | Item 4: `storeContracts?` on the three operations' options, filled by the CLI. It is listed among the published changes. |
| 6. Names | Resolved | "Contract store" is the database table and "snapshot store" the files, with the Migration System line corrected. "Capability" is defined in ADR 207's sense. The capability-gating link now says why that pattern does not apply. The setting's name is with the operator. |
| 7. Published surface | Resolved, with R2-1 | `ControlClient.readContract` is recorded as a break with upgrade instructions, alongside the operation options, the descriptor type, the config types and the error factory. `readContract` returns JSON. |
| 8. Docs | Resolved, with R2-3 | The nonexistent config reference is replaced. The new ADR records both departures from ADR 207 and adds the adoption-table row. |

### Remaining

**R2-1. The client's `readContract` result is a set of values, and the spec does not say whether it is open or closed.**
- `ControlClient.readContract` resolves to a union told apart by `kind` (`'unsupported'`, `'missing'`, `'found'`). Callers receive it and will switch over it.
- `docs/Public API Compatibility.md`, "Sets of values", says such a set is open or closed, and each one is declared in `packages/9-public/value-sets.json`. The compatibility job asks for this.
- Fix: say which it is, and add the declaration to the published changes. I recommend closed: the three cases are exhaustive, since the family either cannot store, or holds a contract for the hash, or does not. Write the reason in the declaration.
- Two methods named `readContract` with different result shapes (the framework capability's `unknown | undefined`, the client's union) is acceptable. The client has to add `'unsupported'`, which the capability expresses by being absent, as `toSchemaView` and other ADR 207 client methods do.

**R2-2. The descriptor's declaration and the adapter's methods can disagree, and the spec does not say what catches it.**
- Item 2 has two sources for one fact: the descriptor says "store", and the adapter implements the two methods.
- If a descriptor declares the store and its adapter lacks a method, `hasContractStore` is true and the family fails, or skips storing, at the first ledger write.
- Fix: when the family first creates the adapter, check that a declared store has both methods, and fail with an invariant error otherwise. This is the same fail-fast approach `createSqlFamilyInstance` takes for an extension's head-ref hash (`assertDescriptorSelfConsistency`). Add a unit test.
- Better still, have the descriptor's declaration *be* the store's methods, for example an optional member that returns them, so the two cannot disagree. Either is fine; say which.

**R2-3. Two paths are wrong.**
- The config loader is `packages/1-framework/3-tooling/config-loader/src/orm-section.ts`, not under `1-core` (item 7 and "The framework change").
- `build-a-target-package.md` is `skills/prisma-8/references/build-a-target-package.md`, not under `docs/` (item 9).

## Round 1

### Verdict (round 1)

The purpose and the decisions hold up, and I do not challenge them: an optional ability, the setting in the project config, on by default, unset meaning "where the family can", and the CLI deciding. The mechanism needs changes before it can be built without guessing:

- the framework ability includes a store method that nothing in the framework can call (finding 1);
- the SQL family cannot decide whether it has the ability at the moment the spec needs it to (finding 2);
- three behaviours are left open: when the refusal happens, the unrecorded-snapshot warning, and how the setting reaches programs that use the control client (findings 3 to 5).

The rest is naming and completeness. With findings 1 to 5 settled in the spec, it passes.

### Findings (round 1), most important first

#### 1. The framework ability's store method has no caller in the framework, and cannot have one without breaking the transaction rule

Spec: item 1 puts both a store method and a read method in `ContractStoreCapable`. Item 3 has the SQL family store the contract inside its own ledger write, through the adapter.

Evidence:
- The only writer is the runner. It stores the contract and then the ledger row "in the runner's transaction, so a reader never sees a ledger row whose contract is missing" (spec, "Where it stands today"; `PostgresControlAdapter.writeLedgerEntry`'s doc comment, quoted in research section 1).
- The CLI never holds that transaction. So a framework-level store method that the CLI called would break the very rule the spec keeps.
- Under item 3 the store is called by the SQL family on its own adapter. No framework code calls the framework's store method.
- ADR 185 puts an SPI type at the lowest layer that *consumes* it. The consumer of the write is the SQL family, so the write SPI belongs to `SqlControlAdapter`, which item 2 already gives it.
- ADR 207's capabilities are what the framework asks a family for. A method no consumer calls is speculative surface, and it becomes fixed at `8.0.0`.

Fix:
- Make `ContractStoreCapable` the read only: `readContract({ driver, storageHash })`. Its presence, through `hasContractStore`, is what the CLI checks before refusing under `true`.
- Keep storing as the SQL family's own SPI: the optional adapter methods of item 2, called from the family's ledger write (item 3).
- Say in the spec that a family with the ability must store, in the runner's transaction, every contract its runner is handed. That is the promise the read side relies on.
- Another family that gains the ability later stores in its own runner path, in the same way.

#### 2. The SQL family cannot know, when the instance is built, whether its adapter has the store, and the cited precedent works differently

Spec: item 2 says "The SQL family instance has the ability's methods only when its adapter has them", "checked by the family as it checks the optional `holdSignatureLock?`".

Evidence:
- `createSqlFamilyInstance` builds the control adapter lazily, on first use, and says why (lines 573 to 586): "Merely building a family instance must not instantiate the adapter — that would change the load/instantiate semantics of the whole stack wherever a family is created". The instance is an object literal, so whether it has a method is fixed when the literal is built, before any adapter exists.
- `holdSignatureLock?` is checked *at call time* inside `signSpaces` (line 793, `if (controlAdapter.holdSignatureLock === undefined)`). It changes how a member works, not which members the instance has. It is not a precedent for an instance whose shape depends on the adapter.
- The nearest real precedents are `inferPslContract`, `buildPslContract` and `accessChangesOf`. They are read off the *target descriptor*, which exists at build time. But the instance always has those methods and throws when the hook is missing (lines 600 to 603 and 1080 onward). So today `hasPslContractInfer` is true for every SQL target whether or not it can infer. The spec wants better than that, which is right, but it has to say how.
- `SqlControlFamilyInstance` is published in `@prisma/orm-family-sql` (`./family/control`). The spec does not say how its type expresses members that may be absent.

Fix: say where the declaration lives so the family can decide at build time without creating the adapter. Two options consistent with the code:
- **(a)** `SqlControlAdapterDescriptor`, which today has only `create`, gains an optional member that the family reads at build time. Only the descriptor exists then.
- **(b)** The family creates the adapter early only when it must answer `hasContractStore`, which the lazy-creation comment argues against.

I recommend (a), because it follows how the target descriptor's hooks are read. Then state:
- the adapter provides both store and read, or neither;
- the published `SqlControlFamilyInstance` type gains the read method as optional, or the factory returns `SqlControlFamilyInstance & Partial<ContractStoreCapable>`;
- the new ADR records that this capability, unlike `PslContractInferCapable`, is absent rather than throwing, and why.

#### 3. "Refuses before it changes anything" needs a place, and a list of commands

Spec: item 5, `true`: "a command that would store them refuses, before it changes anything, when the family has no contract store".

Evidence:
- Every command that changes the database first brings the Prisma contract space up to date. ADR 339 says "A refused, cancelled or failed command is no longer guaranteed to change nothing: it may have brought Prisma's own tables up to date."
- "A command that would store them" is undefined for:
  - `db migrate` with nothing pending;
  - `db update` when the database is already at its contract;
  - a run that only changes the policies;
  - `db sign`, which stores none.
- The answer changes whether `true` blocks a deploy that applies nothing.

Fix: state that the check runs before the Prisma contract space phase. It needs only the family instance, so it can. Name the commands it applies to (`db init`, `db update`, `db migrate`, including their dry runs or not), and say whether it refuses when the plan would store nothing. I recommend refusing whenever one of those commands runs. The setting describes the project, not one plan, so a deploy that applies nothing today should not pass and then fail at the next one.

#### 4. The unrecorded-snapshot warning becomes wrong, and `true` changes what it should do

Evidence:
- `unrecordedSnapshotWarning` (`cli/src/orm/db/unrecorded-snapshots.ts`) says "… applies that migration, but the database records no contract for it". It is published through the control client's `onUnrecordedSnapshot` listener (`UnrecordedSnapshotListener`, `control-api/types.ts` line 218).
- On SQLite, MySQL and MongoDB the database never records a contract, so the warning already says something that is not the cause. With `storeContracts: false` it would be wrong on PostgreSQL too.
- With `true`, an unreadable snapshot leaves exactly the gap the user asked never to have, and the spec says nothing about it.

Fix: decide in the spec. I recommend:
- the warning fires only when the command stores contracts, meaning the setting is not `false` and the family has the ability;
- with `true`, an unreadable snapshot refuses before anything changes;
- or, if a warning is kept there, say why.

Add the warning's tests to "How it is checked".

#### 5. "Applied in the command-line tool only" leaves programs that use the control client out, and the published options that carry the setting are not listed

Evidence:
- `ControlClientOptions` takes no config (`control-api/types.ts`, lines 73 to 91). The per-operation options (`MigrateOptions` and the `db init` and `db update` options) carry what a command reads from the config, such as `migrationsDir`.
- So the setting has to reach the runner as an operation option of the control client, and the refusal has to happen there or in each command.
- ADR 339 put the Prisma contract space phase in the control client for exactly this reason: "a program that uses the client gets it too".
- A deploy tool that uses the control client directly would otherwise store contracts whatever the project says.

Fix:
- Say that the control client applies the setting, through a new option on the three operations' option types.
- Say that the CLI passes it from `prisma.config.ts`, and that the refusal belongs in the control client.
- List those option types among the published changes in `@prisma/orm-toolchain`.

#### 6. Names: "contract store" already means the on-disk snapshots, `migrations.storeContracts` reads as the same thing, and "ability" is new vocabulary

Evidence:
- `docs/architecture docs/subsystems/7. Migration System.md`, line 612, annotates `snapshots/` as "content-addressed contract store, shared by every migration". The ADR index's entry for ADR 339 calls the PostgreSQL table "PostgreSQL's contract store". So "contract store" names two things today.
- The glossary calls the on-disk one the "snapshot store" (entries for `PN-MIG-CHECK-005` and `006`).
- `migrations.storeContracts` sits beside `migrations.dir`, the directory that already stores contracts under `snapshots/`. Read cold, it says "store contracts in the migrations directory".
- The spec says "ability" throughout, but the code names (`ContractStoreCapable`, `control-capabilities.ts`) and ADR 207 say "capability". The glossary's "Capability" entry means a contract capability such as `db.returning`.
- The spec also links the capability-gating pattern, which is about contract capability keys. An implementer could take that as a cue to add a `db.` or `conn.` key. This is not one.

Fix:
- Keep "contract store" for the database table, since the ADR index already uses it. Change line 612 of the Migration System doc to "snapshot store".
- Have the new glossary entry say how the two differ.
- Ask the operator for a setting name that says "in the database". The spec already leaves the name open; give the cold-read reason.
- Either use ADR 207's "capability" in prose ("an optional family capability, in ADR 207's sense, not a contract capability"), or define "ability" once and say how it differs. Do not leave both words unexplained.
- Replace the capability-gating link with one sentence saying why that pattern does not apply here.

#### 7. The published-surface list is incomplete

The spec lists the `writeLedgerEntry` break, the family instance members, the capability exports, the client method and the config type. Missing:
- **`ControlClient.readContract` is a new required method on an interface callers implement.** Test doubles and the `createClient` factories passed to `executeMigrateShowPlan` implement it. That is a break with upgrade instructions, as `bringPrismaSpaceUpToDate` was in `rc.26` ("Code that implements `ControlClient` itself … adds the method").
- **The operation option types of finding 5.**
- **The return type of `readContract`.** A contract stored by an earlier release may not deserialize with the current family, and Studio and the Console want JSON. Make it the stored JSON (`unknown`, as `destinationContractJson` is), not a deserialized `Contract`, and say so.
- **The refusal's error.** If it is built by an exported factory in `@prisma/orm-framework/errors`, that export is new published surface.
- **`PrismaConfig` and `defineConfig`.** Adding the setting changes their fingerprint, and both already carry `rc.28` break records (seen in the slice 9 review). Expect their records to be re-recorded.

Fix: add these to "The framework change", with upgrade instructions for `ControlClient` implementers beside those for `writeLedgerEntry` implementers.

#### 8. Docs: one named doc does not exist, and ADR 207 asks for its deviation to be recorded

Evidence:
- There is no config reference in this repository. Nothing under `docs/` documents `prisma.config.ts`'s keys. The keys are described in `skills/prisma-8/references/migrations.md` and in the user docs site (prisma/web).
- ADR 207 ends: "New capabilities should follow the same template; deviations should be motivated and recorded". Its adoption table lists the capabilities that exist.
- This capability deviates from ADR 207's template in two ways:
  - it is the first one that reads the database, not a view built from data in hand;
  - its presence depends on the target's adapter, not only on the family.

Fix:
- Replace "the config reference" with the actual places: the skill reference, the CLI README, and a note for the docs site.
- Have the new ADR record both deviations and add a row to ADR 207's table.
- Add `skills/prisma-8/references/build-a-target-package.md`, which target authors follow and which should say how a target provides the store.

### Checked in round 1, no finding

- **No target special case in disguise.** The framework names no target or table. The refusal names the missing capability (ADR 207, principle 4). Only PostgreSQL provides the capability now, and others can add it later without changing anything else. MongoDB's family is untouched and simply lacks the capability.
- **The table stays part of PostgreSQL's Prisma contract space.** That is right under ADR 339's rule that, within a major version, the space's migrations only add.
- **The setting belongs in the project config, not the database config.** The reason holds: the database config holds rules the database enforces on every tool, and this protects no data.
- **The atomicity rule is kept** once finding 1 is applied: store and ledger row in the runner's transaction, store first.
- **`MigrationRunnerPerSpaceOptions.migrationEdges[].destinationContractJson` staying** as the way the runner receives the contract is right. Removing contracts there, in the control client, is the single point that applies the setting.
