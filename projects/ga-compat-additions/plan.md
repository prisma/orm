# Additions never break user code: plan

Spec: [spec.md](spec.md). Stream plan: `projects/ga-compatibility/plan.md` on branch `ga-compatibility`, project 5.

## Status

| Slice | State | Pull request |
| --- | --- | --- |
| 1. Open and closed sets, outside the framework domain | Merged | prisma/orm#31246 |
| 1b. Open and closed sets in the framework domain | Built; in review | |
| 2. Error codes do not disappear | Merged | prisma/orm#31245 |
| 3. The name rule | Agreed 2026-11-29: `fragment` moves to `db`, and an extension's aggregate operation is not refused for a collection method added after 8.0; being built | |
| 4. Interfaces users implement | Done: the API check reported a required member planted on the cache middleware's store interface, so no list is needed (ADR 336) | prisma/orm#31246 |

## Slices

### 1. Open and closed sets

- List every exported union of literals, and every exported union of objects told apart by `kind`, from the `api.txt` listings under `packages/9-public/@prisma/*/`. About 120 lines match today; many name the same type through two entrypoints.
- Skip types that project 3 (reducing exports, prisma/orm#31241 and its successors) makes private. Agree the order with that session before editing a type it is changing.
- Add `(string & {})` to each open union of strings. For a union of objects, decide per type how its catch-all member looks without spoiling narrowing on `kind`, and record the choice.
- List closed sets, with reasons, in a file the check reads. Expected closed sets: maturity levels, `CodecTrait` (ADR 214 relies on it staying closed), the SQL aggregate alphabet `AggregateFn` (ADR 020).
- Add a check, run in CI beside the API check, that fails on an exported set that is neither open nor listed closed. Its test plants an unmarked set and sees it fail.
- Record the type changes in each package's `api-breaks.json`.
- Before the cut of 8.0, `packages/9-public/value-sets.json` has no entry with status `pending`. This is item 22 of `planning/rollout-8.0.md` on branch `planning/prisma-8-ga`, owned by this project.

### 2. Error codes do not disappear

- Before this slice, `pnpm check:error-reference` failed when a code in source was missing from `docs/reference/error-reference.md`, and nothing failed when a code stopped being raised.
- `pnpm api:compat:error-codes`, a step of the API compatibility job, compares the codes in the `dist` of the last release's published packages with the codes in the build. A missing code fails unless `packages/9-public/removed-error-codes.json` records it, or `removed-packages.json` records its package. A stale record fails. A change to the records must be named in the pull request description.
- The build side is the built JavaScript, not the source: three codes are defined in source but in no published bundle.
- The session building Prisma's own tables removes no code in prisma/orm#31234 or #31242. It will record its later rename of the marker's codes itself.

### 3. The name rule

Agreed with Will on 2026-11-29. Recorded in ADR 342.

- `fragment` is a member of the facade's client: `db.fragment`, `tx.fragment`, the serverless client and its connections, Supabase's role-bound clients, and the SQLite and MySQL clients. `orm()`'s client holds only the contract's namespaces or models; the SQLite special case is gone. The MongoDB client holds none of our names.
- A contributed aggregate operation is refused only for the collection members 8.0 has (`reservedCollectionMemberNames`). A member added later goes on `collectionMembersAddedAfter8_0`, and an operation with its name wins on that client. Nothing moves under `using`.
- The shared registries (column operators, aggregate operations, `using` methods) still refuse two contributions with one name; not part of this project.
- ADRs 020 and 259 updated in place; the stream spec's section 5.1 gains the client half.
- An upgrade-instruction entry for `db.orm.fragment` → `db.fragment`.

### 4. Interfaces users implement

- No list. Plant a required member on one interface users implement, in a package few others depend on, run the API check for that package only, and confirm it fails. Record the result in the stream plan and in this plan.
- Done as part of slice 1's verification; it needs no pull request of its own unless slice 1's inventory finds an implemented interface that no exported function accepts.

## Machine load

Every build, install, type check, multi-package lint and test runs through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`. No whole test suite, whole-repository build or check over every package runs locally; CI runs those.
