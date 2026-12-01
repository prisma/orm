# Additions never break user code: plan

Spec: [spec.md](spec.md). Stream plan: `projects/ga-compatibility/plan.md` on branch `ga-compatibility`, project 5.

## Status

| Slice | State | Pull request |
| --- | --- | --- |
| 1. Open and closed sets, outside the framework domain | Merged | prisma/orm#31246 |
| 1b. Open and closed sets in the framework domain | Merged | prisma/orm#31257; sets on types that are not exported moved to 1c |
| 1c. Sets on types that are not exported | Merged. The check reads types that are not exported, a set on the members of one `kind`, and refuses a numbered name on a set without a catch-all member; every set it finds is decided in [unexported-sets.md](unexported-sets.md) | prisma/orm#31293 |
| 1d. Unions told apart by a property other than `kind` | Merged | prisma/orm#31304 |
| 2. Error codes do not disappear | Merged | prisma/orm#31245 |
| 3. The name rule | Merged | prisma/orm#31259 |
| 3b. Query operations keyed by name and codec | Not started; must merge before 8.0. | |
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

- `pnpm api:sets` read a union of objects only when `kind` told its members apart. It now reads a union whose members do not all have a literal `kind` by the property that tells them apart, as "Sets of values" in `docs/Public API Compatibility.md` describes exactly: a candidate is a property every member gives as a literal, a union of literals or a `FutureCase`; each candidate whose values do not overlap between members is a set of its own (so a constant property two classes fix differently is one too); failing that, the candidate whose shared values are each the whole value of every member that has them, with the most values. Members may be inline, named classes, interfaces or object-type aliases (with inherited properties), or name another such union. Such a set is named `Type.property`, and a set on the inline members of one value `Type.value.property`. A property whose values are `true` and `false` is not a set, but the sets on the members of each answer are. It reads nothing for a union with a member it cannot read as an object (`AppliedStatementReport`, `DbSignSpaceOutcome`), one whose candidates overlap otherwise, or one whose discriminating property is typed through a type parameter.
- Open, each with a member for a later value: `DatabasePolicyDifference.setting`, `FailedTypeChange.by`, `SpaceSignConflict.reason`, `SpaceSignOutcome.status`, `ContractAtResult.provenance`, `ContractSourceProvider.format` (the published config loaders return it and our family packages write it), `TaggedLiteralCanonicalization.false.reason`, `WrittenScalarResult.false.reason` and `.false.found`, `GeneratorFunctionResolution.false.reason`, and PostGIS `Geometry.type` (also published as `GeometryValue`). PostGIS's member for a later value carries only `type` and `srid`, since a later geometry type such as a collection has no `coordinates`, so code that reads `coordinates` narrows on `type` first; that is a recorded break with upgrade instructions. `describeTaggedLiteralFailure()` takes any reason and words an unknown one generically.
- The targets' unions of migration calls are no longer published. MongoDB's `planCalls()`, `renderOps()`, `renderCallsToTypeScript()` and `PlannerProducedMongoMigration`, and SQLite's rename `companions`, now use the framework's `OpFactoryCall` interface, as MySQL and SQLite already did elsewhere, so a later 8.x release may add a migration factory. Mongo `OpFactoryCall` and `RewriteCall`, `MysqlOpFactoryCall`, `SqliteOpFactoryCall` and `RenameCompanionCall` leave the listings; the removals are recorded breaks with upgrade instructions.
- Closed: `AnyMongoSchemaNode.nodeKind` (its visitor), `SpaceSigned.status` and the two relation `cardinality` sets (complete by nature). Input: `TypedUpdateOp.op` and `.$pop.direction`, `TransactionSettlement.by` and its `outcome` sets, `BlockSpec.mode`, `RlsEntityHandle.entityKind`, and the Postgres `AnyAlterTableAction`, which users only pass in, inside the DDL nodes they give the control adapter's `lower()`.
- Our readers of the opened sets have real defaults. A family that reports a signature `db sign` does not know gives `CLI.UNEXPECTED`, naming the spaces whose contract signatures it already wrote; running it again is safe. The CLI's own code then reads a closed type of the outcomes it returns, so `status === 'conflict'` still narrows to the hash conflict there. A type change converted in a way the CLI does not know gets its own wording and advice that names no cast. Defaults only our own code can reach throw `InvariantError`: the contract lookup's provenance, a written scalar's or tagged literal's reason, each reader that words a generator function's reason, and a PostGIS geometry type at the encoders. MongoDB's `renderOps()` lowers a call that is not one of the target's, such as an extension's, through its own `toOp()`, as the SQL targets do, and refuses an operation that is not a MongoDB one with `MIGRATION.INVALID_OPERATION_ENTRY`. `contract-psl` keeps its own copy of the tagged-literal reason table: sharing the psl-parser one would publish a name only for internal reuse, and its copy already throws on a reason it does not know. The CLI's JSON output schema accepts any policy setting and a string or list of strings as its value.
- Every open set now says so through one named type, `NonExhaustive` in `@internal/utils/types` (published as `@prisma/orm-framework/utils/types`), in place of the hand-written catch-all members. `NonExhaustive<'a' | 'b'>` adds `(string & {})`, and takes only a union of strings. `NonExhaustive<A | B, 'kind'>` adds a member whose `kind` is a `FutureCase`, with the properties the members share computed, not retyped; a third argument names the properties it keeps where a later member may lack the rest (PostGIS `Geometry` keeps `srid`; `RelationModelSource` keeps only `kind`, since a later kind may name its model another way, so code reads `source` after narrowing on `kind`, a recorded break). The helper is a union, not a conditional type, so `Geometry`, `ColumnDefault` and every other type written with it keep their own names in hovers, errors and an application's emitted declarations, and an application exporting an inferred contract, row or client needs no import of `FutureCase`. An exported value whose inferred type is a narrowed value of an open union of objects or holds its discriminant (`export const kind = value.kind`, a function returning the value from its `default` branch) prints `FutureCase`, and one holding an open union of strings written on a property (`RuntimeErrorEnvelope.category`, a middleware event's `outcome`) prints `NonExhaustive<…>`; an application under pnpm cannot name either from `@prisma/orm-framework`, so `entryTypeReexports` in `@internal/publish-surface/shells` declares that every facade and extension entry re-exports both as types, and the shell build writes it (ADR 242, ADR 341); platform packages do not. `declaration-emit.test.ts` emits such values for `ColumnDefault`, `Geometry`, an inline set, and a middleware context's `scope` from a file that imports only `@prisma/orm-postgres/runtime`. Asking users to annotate instead was rejected: it breaks the code the upgrade instructions recommend. `FutureCase` is a single-member ambient string enum: a string at run time, not offered in completion, and not writable, so the old `'%future added value'` member, which completion offered and users could build, is gone. Our defaults assign to `FutureCase` and check the values they know, since there is no later value to compare with; the comparisons with `'%future added value'`, which never matched at run time, are gone. `pnpm api:sets` reads `NonExhaustive<…>` as the union it stands for, no longer reads the old string, and refuses a catch-all written by hand on a union of strings or objects. `@internal/type-implementations` now depends on `@internal/utils` for the type, which is neither a database nor a family package. ADR 341, `docs/Public API Compatibility.md` and the pending upgrade instructions describe the helper. Template catch-alls (`` (`MIGRATION.${string}` & {}) ``) and `(number & {})` are unchanged.
- Must merge before 8.0, for the same reason as 1c.

### 2. Error codes do not disappear

- Before this slice, `pnpm check:error-reference` failed when a code in source was missing from `docs/reference/error-reference.md`, and nothing failed when a code stopped being raised.
- `pnpm api:compat:error-codes`, a step of the API compatibility job, compares the codes in the `dist` of the last release's published packages with the codes in the build. A missing code fails unless `packages/9-public/removed-error-codes.json` records it, or `removed-packages.json` records its package. A stale record fails. A change to the records must be named in the pull request description.
- The build side is the built JavaScript, not the source: three codes are defined in source but in no published bundle.
- The session building Prisma's own tables removes no code in prisma/orm#31234 or #31242. It will record its later rename of the marker's codes itself.

### 3. The name rule

Agreed on 2026-11-29. Recorded in ADR 342.

- `fragment` is a member of the facade's client: `db.fragment`, `tx.fragment`, the serverless client and its connections, Supabase's role-bound clients, and the SQLite and MySQL clients. `orm()`'s client holds only the contract's namespaces or models; the SQLite special case is gone. The MongoDB client holds none of our names.
- A contributed aggregate operation is refused only for the collection members 8.0 has (`reservedCollectionMemberNames`). Until 8.0.0 a new member goes on that list; an operation named like a member added after 8.0.0 wins on that client. An operation named like a member every object inherits (`valueOf`, `toString`) is refused too. Nothing moves under `using`.
- The shared registries (query operations, aggregate operations, `using` methods): ADR 342 records the decision; slice 3b builds it.
- ADRs 020 and 259 updated in place; the stream spec's section 5.1 gains the client half.
- An upgrade-instruction entry for `db.orm.fragment` → `db.fragment`.

### 3b. Query operations keyed by name and codec

- The query operation registry (`createOperationRegistry` in `packages/1-framework/1-core/operations`, filled from each package's `queryOperations()`) is keyed by name alone, so two packages cannot both have a `distance`, even for different codecs. Key it by name and the codec each operation applies to, resolving an operation attached by a trait to every codec that carries the trait, as the aggregate registry already does.
- Key the contract's emitted types the same way. Today the emitter joins each package's `QueryOperationTypes` with `&`, which merges two entries with one name into one that fits neither.
- `fns.<name>` chooses by the codec of its first argument when two operations share the name.
- Refuse at start-up, with `CONTRACT.PACK_CONTRIBUTION_INVALID` naming both packages and the codec: two operations from different packages with one name for one codec; an operation named like a built-in `fns` function or a built-in field method; two aggregate overloads from different packages that resolve to one input codec, where today an exact claim silently beats a trait claim (within one package an exact claim may still shadow its own trait claim, as Postgres's `min`/`max` do for `varchar`). Check query operations at `contract emit` too, as aggregates are.
- Extension authors keep writing one record per package, keyed by name.
- This changes the framework's operation registry, within this project's agreement to change the framework domain for its goals.
- Measure the type-checking cost before and after on `examples/prisma-8-demo` with `pnpm typecheck --extendedDiagnostics`, as ADR 259 did.
- Must merge before 8.0: generated `contract.d.ts` files and the copies in migration snapshots keep the `&`, and published APIs (`OperationRegistry.entries()`, `ExecutionContext.queryOperations`, `createFunctions`) expose the name-keyed shape.

### 4. Interfaces users implement

- No list. Plant a required member on one interface users implement, in a package few others depend on, run the API check for that package only, and confirm it fails. Record the result in the stream plan and in this plan.
- Done as part of slice 1's verification; it needs no pull request of its own unless slice 1's inventory finds an implemented interface that no exported function accepts.

## Machine load

Every build, install, type check, multi-package lint and test runs through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. No whole test suite, whole-repository build or check over every package runs locally; CI runs those.
