# Additions never break user code: plan

Spec: [spec.md](spec.md). Stream plan: `projects/ga-compatibility/plan.md` on branch `ga-compatibility`, project 5.

## Status

| Slice | State | Pull request |
| --- | --- | --- |
| 1. Open and closed sets, outside the framework domain | Merged | prisma/orm#31246 |
| 1b. Open and closed sets in the framework domain | Merged | prisma/orm#31257; sets on types that are not exported moved to 1c |
| 1c. Sets on types that are not exported | Merged. The check reads types that are not exported, a set on the members of one `kind`, and refuses a numbered name on a set without a catch-all member; every set it finds is decided in [unexported-sets.md](unexported-sets.md) | prisma/orm#31293 |
| 1d. Unions told apart by a property other than `kind` | Not started; must be done before 8.0. | |
| 2. Error codes do not disappear | Merged | prisma/orm#31245 |
| 3. The name rule | Agreed 2026-11-29: `fragment` moves to `db`, and an extension's aggregate operation is not refused for a collection method added after 8.0; being built | |
| 4. Interfaces users implement | Done: the API check reported a required member planted on the cache middleware's store interface, so no list is needed (ADR 336) | prisma/orm#31246 |

## Slices

### 1. Open and closed sets

- List every exported union of literals, and every exported union of objects told apart by `kind`, from the `api.txt` listings under `packages/9-public/@prisma/*/`. About 120 lines match today; many name the same type through two entrypoints.
- Skip types that project 3 (reducing exports, prisma/orm#31241 and its successors) makes private. Agree the order with that session before editing a type it is changing.
- Add `(string & {})` to each open union of strings. For a union of objects, decide per type how its catch-all member looks without spoiling narrowing on `kind`, and record the choice.
- List closed sets, with reasons, in a file the check reads. A set stays closed only on one of the grounds ADR 341 lists; one whose growth is up to us, a stored format's included, is open. Expected closed sets: maturity levels, the SQL aggregate alphabet `AggregateFn` (ADR 020).
- Add a check, run in CI beside the API check, that fails on an exported set that is neither open nor listed closed. Its test plants an unmarked set and sees it fail.
- Record the type changes in each package's `api-breaks.json`.
- Slice 1c merges before the cut of 8.0. This is item 23 of `planning/rollout-8.0.md` on branch `planning/prisma-8-ga`, owned by this project.

### 1b. Sets in the framework domain

- This slice changes types in the framework domain (`packages/1-framework`), which the project's rules otherwise keep unchanged. We agreed to it in the design discussion on 2026-11-29, because the policy holds only when the framework's own exported sets are declared too: an error code or a migration statement the framework exports reaches users as much as a target's does.
- The change is limited to declaring the framework's own sets and giving its own code default branches. Code is not moved into the framework to share it between families; each family handles a kind it cannot meet itself.

### 1c. Sets on types that are not exported

- `pnpm api:sets` reads types that are not exported as well as exported ones, because a type that is not exported still reaches users when an exported type refers to it, such as a target's operation details or the PSL parser's argument types.
- The check refuses a set without a catch-all member on a type with a numbered name such as `Foo_2`, since the bundler may number it differently in the next build. The two such cases, the contract builder's foreign key `onDelete` and `onUpdate`, are now typed with the declared `ReferentialAction`. Every set the check finds is decided in [unexported-sets.md](unexported-sets.md).
- `ArgTypeKind` is already open (slice 1b). This slice opens the `kind` of `ArgTypeVariant`, the value users actually switch over, and derives one type from the other so they cannot drift.
- Read a set on a property of one member of a union, too, such as the `reason` of `InstalledSpacePosition`'s `unreachable` member, which users receive through `classifyInstalledSpaceRow`.
- Decide each by the direction rule in ADR 341, as slices 1 and 1b did, and give each opened set's own code a real default, checked as ADR 341 asks: by the compiler for a union of objects, by a test for a union of strings or numbers.
- Must merge before 8.0: a set that grows after 8.0 without a catch-all member breaks a user's exhaustive `switch`.
- Open question, to settle before 8.0: whether `ControlPolicy` stays closed. ADR 341 lists it as closed because ADR 224 fixes its four values so the verifier and planner dispatch over each one. Two reviews of slice 1b pointed out that only our own verifier and planner switch over it, and ADR 341 says a set is not closed only because adding a value would be our own change. ADR 224 itself says a fifth value is "a deliberate framework-level change", not that it waits for a major version. Slice 1b left it closed and did not change ADR 224.

### 1d. Unions told apart by a property other than `kind`

- `pnpm api:sets` read a union of objects only when `kind` told its members apart. It now reads a union whose members do not all have a literal `kind` by the property that tells them apart, as "Sets of values" in `docs/Public API Compatibility.md` describes exactly: a candidate is a property every member gives as a literal, a union of literals or the placeholder; each candidate whose values do not overlap between members is a set of its own (so a constant property two classes fix differently is one too); failing that, the candidate whose shared values are each the whole value of every member that has them, with the most values. Members may be inline, named classes, interfaces or object-type aliases (with inherited properties), or name another such union. Such a set is named `Type.property`, and a set on the inline members of one value `Type.value.property`. A property whose values are `true` and `false` is not a set, but the sets on the members of each answer are. It reads nothing for a union with a member it cannot read as an object (`AppliedStatementReport`, `DbSignSpaceOutcome`), one whose candidates overlap otherwise, or one whose discriminating property is typed through a type parameter.
- Open, each with a placeholder member: `DatabasePolicyDifference.setting`, `FailedTypeChange.by`, `SpaceSignConflict.reason`, `SpaceSignOutcome.status`, `ContractAtResult.provenance`, `ContractSourceProvider.format` (the published config loaders return it and our family packages write it), `TaggedLiteralCanonicalization.false.reason`, `WrittenScalarResult.false.reason` and `.false.found`, `GeneratorFunctionResolution.false.reason`, and PostGIS `Geometry.type` (also published as `GeometryValue`). The PostGIS placeholder carries only `type` and `srid`, since a later geometry type such as a collection has no `coordinates`, so code that reads `coordinates` narrows on `type` first; that is a recorded break with upgrade instructions. `describeTaggedLiteralFailure()` takes any reason and words an unknown one generically.
- The targets' unions of migration calls are no longer published. MongoDB's `planCalls()`, `renderOps()`, `renderCallsToTypeScript()` and `PlannerProducedMongoMigration`, and SQLite's rename `companions`, now use the framework's `OpFactoryCall` interface, as MySQL and SQLite already did elsewhere, so a later 8.x release may add a migration factory. Mongo `OpFactoryCall` and `RewriteCall`, `MysqlOpFactoryCall`, `SqliteOpFactoryCall` and `RenameCompanionCall` leave the listings; the removals are recorded breaks with upgrade instructions.
- Closed: `AnyMongoSchemaNode.nodeKind` (its visitor), `SpaceSigned.status` and the two relation `cardinality` sets (complete by nature). Input: `TypedUpdateOp.op` and `.$pop.direction`, `TransactionSettlement.by` and its `outcome` sets, `BlockSpec.mode`, `RlsEntityHandle.entityKind`, and the Postgres `AnyAlterTableAction`, which users only pass in, inside the DDL nodes they give the control adapter's `lower()`.
- Our readers of the opened sets have real defaults. A family that reports a signature `db sign` does not know gives `CLI.UNEXPECTED`, naming the spaces whose contract signatures it already wrote; running it again is safe. The CLI's own code then reads a closed type of the outcomes it returns, so `status === 'conflict'` still narrows to the hash conflict there. A type change converted in a way the CLI does not know gets its own wording and advice that names no cast. Defaults only our own code can reach throw `InvariantError`: the contract lookup's provenance, a written scalar's or tagged literal's reason, each reader that words a generator function's reason, and a PostGIS geometry type at the encoders. MongoDB's `renderOps()` lowers a call that is not one of the target's, such as an extension's, through its own `toOp()`, as the SQL targets do, and refuses an operation that is not a MongoDB one with `MIGRATION.INVALID_OPERATION_ENTRY`. `contract-psl` keeps its own copy of the tagged-literal reason table: sharing the psl-parser one would publish a name only for internal reuse, and its copy already throws on a reason it does not know. The CLI's JSON output schema accepts any policy setting and a string or list of strings as its value.
- Must merge before 8.0, for the same reason as 1c.

### 2. Error codes do not disappear

- Before this slice, `pnpm check:error-reference` failed when a code in source was missing from `docs/reference/error-reference.md`, and nothing failed when a code stopped being raised.
- `pnpm api:compat:error-codes`, a step of the API compatibility job, compares the codes in the `dist` of the last release's published packages with the codes in the build. A missing code fails unless `packages/9-public/removed-error-codes.json` records it, or `removed-packages.json` records its package. A stale record fails. A change to the records must be named in the pull request description.
- The build side is the built JavaScript, not the source: three codes are defined in source but in no published bundle.
- The session building Prisma's own tables removes no code in prisma/orm#31234 or #31242. It will record its later rename of the marker's codes itself.

### 3. The name rule

Waits for Will's answer on the proposal in the spec.

- `db.fragment` and `tx.fragment` on the PostgreSQL, SQLite and Supabase clients; remove `fragment` from `orm()`'s client and the SQLite special case. Check the MongoDB client for any of our names beside model names.
- Contributed aggregate operations' reducers under `using`; remove `ORM.AGGREGATE_OPERATION_RESERVED` and its reserved-name list.
- Decide the shared registries (column operators, aggregate operations, `using` methods), with evidence.
- A new decision record for the rule; update ADRs 020, 259 and 272, the ORM client README, the aggregate descriptor guide and the error reference; add the client half to section 5.1 of the stream spec.
- An upgrade-instruction entry for `db.orm.fragment` → `db.fragment` and for extension reducers under `using`.

### 4. Interfaces users implement

- No list. Plant a required member on one interface users implement, in a package few others depend on, run the API check for that package only, and confirm it fails. Record the result in the stream plan and in this plan.
- Done as part of slice 1's verification; it needs no pull request of its own unless slice 1's inventory finds an implemented interface that no exported function accepts.

## Machine load

Every build, install, type check, multi-package lint and test runs through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. No whole test suite, whole-repository build or check over every package runs locally; CI runs those.
