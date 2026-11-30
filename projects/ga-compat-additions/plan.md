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
| 3. The name rule | Merged | prisma/orm#31259 |
| 3b. Query operations keyed by name and column type | Not started; must merge before 8.0. | |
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

- `pnpm api:sets` reads a union of objects only when `kind` tells its members apart. A scan found 26 exported unions told apart by another literal property, such as `DatabasePolicyDifference` (by `setting`), `SpaceMarkerConflict` (by `reason`), `TransactionSettlement` (by `by`), `ContractSourceProvider` (by `format`) and the op-factory-call unions of three targets (by `factoryName`).
- Extend the check to read them. A union told apart by `true` and `false` is complete by its nature and is skipped; the docs say so.
- Decide each by ADR 341. An open one gets a member whose discriminating property is `'%future added value'`, as `AppliedStatementReport` has for `verb`.
- The reason a tagged literal could not be read is open on `ParsedWrittenScalar` and still closed on `TaggedLiteralCanonicalization`, `WrittenScalarResult` and `describeTaggedLiteralFailure`; open the three together here.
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
- The shared registries (column operators, aggregate operations, `using` methods) still refuse two contributions with one name; not part of this project.
- ADRs 020 and 259 updated in place; the stream spec's section 5.1 gains the client half.
- An upgrade-instruction entry for `db.orm.fragment` → `db.fragment`.

### 3b. Query operations keyed by name and column type

- The query operation registry (`createOperationRegistry` in `packages/1-framework/1-core/operations`, filled from each package's `queryOperations()`) is keyed by name alone, so two packages cannot both have a `distance`, even for different column types. Key it by name and the column type each operation applies to, resolving an operation attached by a trait to every column type that carries the trait, as the aggregate registry already does.
- Key the contract's emitted types the same way. Today the emitter joins each package's `QueryOperationTypes` with `&`, which merges two entries with one name into one that fits neither.
- `fns.<name>` chooses by the column type of its first argument when two operations share the name.
- Refuse at start-up, with `CONTRACT.PACK_CONTRIBUTION_INVALID` naming both packages and the codec: two operations from different packages with one name for one codec (within one package an exact claim may still shadow its own trait claim, as Postgres's `min`/`max` do for `varchar`); an operation named like a built-in `fns` function or a built-in field method; two aggregate overloads from different packages that resolve to one input type, where today an exact column type silently beats a trait. Check query operations at `contract emit` too, as aggregates are.
- Extension authors keep writing one record per package, keyed by name.
- This changes the framework's operation registry, within this project's agreement to change the framework domain for its goals.
- Measure the type-checking cost before and after on `examples/prisma-8-demo` with `pnpm typecheck --extendedDiagnostics`, as ADR 259 did.
- Must merge before 8.0: generated `contract.d.ts` files and the copies in migration snapshots keep the `&`, and published APIs (`OperationRegistry.entries()`, `ExecutionContext.queryOperations`, `createFunctions`) expose the name-keyed shape.

### 4. Interfaces users implement

- No list. Plant a required member on one interface users implement, in a package few others depend on, run the API check for that package only, and confirm it fails. Record the result in the stream plan and in this plan.
- Done as part of slice 1's verification; it needs no pull request of its own unless slice 1's inventory finds an implemented interface that no exported function accepts.

## Machine load

Every build, install, type check, multi-package lint and test runs through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. No whole test suite, whole-repository build or check over every package runs locally; CI runs those.
