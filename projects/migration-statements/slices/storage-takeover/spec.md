# Slice spec — A removed model or member whose storage a new one takes is asked about

**Project:** [`projects/migration-statements/`](../../spec.md) · **Decision:** [`deferred.md`](../../deferred.md), "A new member or model takes the storage of one the same change removes, with no question" (decided 2026-11-19: ask) and the next entry, "A rename statement for an enum value is refused where the same change without a statement is planned" · **Evidence on main:** `wip/intent-audit/check-report.md` items 2, 3 and 7 (checked at `ba2d689260`) · **Builds on:** [ADR 324 — The same coordinate is the same object](../../../../docs/architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md), [`slices/stored-name-renames/spec.md`](../stored-name-renames/spec.md) · **Linear:** none yet

This spec is our best judgment, checked against the code and docs on main. Where they disagree with the decision, the "Open questions" section says so with a recommendation. Two of those questions (1 and 2) change what the slice must include for the decision to be safe.

## At a glance

```prisma
// origin                          // destination
model Account {                    model Person {
  id   Int    @id                    id   Int    @id
  name String                        name String
  @@map("accounts")                  @@map("accounts")
}                                  }
```

```text
$ prisma db update
Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person". Deleting deletes them, so "Person" starts empty. Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.
✘ [CLI.CONSENT_REQUIRED] This command requires explicit consent, but it was not provided.
→ Run the command again with --rename Account:Person
→ Run the command again with --delete Account
```

`--rename Account:Person` keeps the rows and plans no operation. `--delete Account` empties the table and `Person` starts with no rows. Today the command plans nothing and asks nothing, and the rows of `Account` become rows of `Person`. The same applies to fields (`nick @map("n")` replaced by `alias @map("n")` asks about `User.nick`) and to enum values: `CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"` asks about `Status.CANCELLED`.

## Terms

- **Coordinate, stored name, stored value, statement, origin, destination, paired:** as in the stored-name renames spec.
- **Takeover**, in this document only: an origin model or enum member that nothing pairs (no statement, no same coordinate), whose table, collection or stored value the destination still uses for a new model or member. Not a name for code or messages; messages describe the change.

## What happens today

| Case | PostgreSQL | SQLite | MongoDB |
| --- | --- | --- | --- |
| `Account` removed, new `Person` with `@@map("accounts")` | No operations, no question. Rows read as `Person`. | Same; the apply ran and kept the rows under `Person`. | Same. `modelPairOf` pairs the two root models by storage (`by: 'storage'`). No field is renamed with no statement, but fills and type changes match fields by name. |
| `CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"` | No operations, no question. Rows read as `VOIDED`. | Same | Same |
| Origin `A = "a", B = "b"`, destination `V = "v", N = "a", B = "b"`, with `--rename Role.A:Role.V` | Refused: "the destination enum still stores "a", as enum value "Role.N"… Leave out this statement". Leaving it out applies with no question and the `A` rows become `N`. | Same (seen) | Same refusal in `mongo-enum-value-planning.ts` |

Why, in the code:

- **SQL enum.** `valueChanges` in `packages/2-sql-family/9-family/src/core/migrations/enum-value-planning.ts` skips an origin member the destination lacks when the destination still stores its value under another name (line 442), so no removal is planned and nothing is asked. MongoDB has the same skip in `mongo-enum-value-planning.ts` (line 252).
- **SQL model.** `modelRenamesOf` in `storage-renames.ts` pairs models only by a statement or the same coordinate. The storage diff compares tables by name, and both contracts name `accounts`, so the table is kept and no drop is asked about.
- **MongoDB model.** `modelPairOf` in `mongo-statement-planning.ts` pairs a removed root model with the only new model stored alike (`storedAlike`: same collection after renames, same variant value). `destinationModelOf`, `destinationKeepsModel`, `sharesCollectionInDestination`, `originModelOf` and `arrivalOf` all read that pairing.
- **The `Role` refusal.** `stillStoredRefusal` (SQL line 278, called at 565–567; MongoDB line 353, called at 728) refuses a rename when any destination member stores the old value, including a member the origin does not have.
- **The storage hash.** A takeover where the new model has the same shape, or the new member keeps the same value, leaves the storage section and its hash unchanged (`dafe60…` before and after in `wip/intent-audit/sqlite-log.txt`, item 2). See open questions 1 and 2.

## What the user sees after

### The rule

**An origin model or enum member that nothing pairs is asked about as removed, even when the destination still uses its table, collection or stored value for a new model or member.** `--delete` lets its data go: a new model starts empty, a new field starts as any new field would (empty, its default, a temporary value, or, where no one value fits, only on an empty table), and the rows that held an enum value lose it, or, in a required field, must stop holding it first. `--rename` to the new model or member keeps the data, as a rename statement does today. MongoDB no longer pairs root models by storage.

Nothing about the plan with a statement is new: `--rename Account:Person` and `--rename Status.CANCELLED:Status.VOIDED` already resolve and plan no operation today (item 3 step 1 shows the enum one: "rename enum value … (no operations)"). The slice adds the question when no statement is given, and the `--delete` plan.

### Models

| | PostgreSQL and SQLite | MongoDB |
| --- | --- | --- |
| No statement | Data-loss question about model `Account` (loss `drop`); `CLI.CONSENT_REQUIRED` in a script. | Same question. |
| `--rename Account:Person` | Paired by the statement. Table name unchanged, so no table operation; fields pair by name as for any model rename, and the storage diff plans what else changed. | Paired by the statement. Collection unchanged, so no collection operation; fields pair by name and a field whose `@map` changes is renamed (`renameField`), which closes the round 4 probe Q1 case in `deferred.md`. |
| `--delete Account` | Every row of `accounts` is deleted, destructive, as the operation of the question; then the storage diff plans the table's other changes for `Person`. See open question 4 for the operation. | `deleteDocuments({ collection: 'accounts', filter: {} })`, destructive, before the validator change; then `Person`'s validator and indexes as the diff plans them. Refused when another root model the destination keeps shares the collection (see open question 5). |

The question offers `--rename Account:Person` when `Person` is the only new model stored where `Account` was, and `Account:<new name>` otherwise (open question 6).

### Enum members

| | PostgreSQL and SQLite | MongoDB |
| --- | --- | --- |
| No statement | Data-loss question about `Status.CANCELLED`, as for any removed member, naming each column operation. | Same. |
| `--rename Status.CANCELLED:Status.VOIDED` | No operation: the stored value is kept. As today. | Same. |
| `--delete Status.CANCELLED` | `removeStoredValue` of `"cancelled"` in every column the enum types: NULL in an optional scalar column, taken out of lists, and on a required column the apply stops at the precheck while rows hold it, as for any removal. `VOIDED` starts with no rows. On PostgreSQL the new check still lists `"cancelled"`. | `removeStoredValue` of `"cancelled"` with the same rules as any MongoDB removal. |
| `Role` case: `--rename Role.A:Role.V` | Planned: `replaceStoredValue` `"a"` to `"v"`. `N` starts with no rows. | Same. |
| `Role` case: `--rename Role.A:Role.N` | No operation: the rows keep `"a"` and read as `N`. | Same. |

For the `Role` case the question offers `Role.A:Role.<new name>`, since `V` and `N` are both new; for `Status` it offers `Status.CANCELLED:Status.VOIDED`, the only new member (`onlyNewMember`, unchanged).

### Variants

SQL already asks: a removed variant's rows are deleted by its discriminator value and asked about as the model (`rewriteOf` in `variant-planning.ts`), and `--rename Bug:Defect` keeps them. MongoDB pairs a removed variant with the only new variant of the same value and asks nothing. Whether this slice changes that is open question 3.

## Does it close item 3 and the `Role` refusal?

**The `Role` refusal (item 7, last case): yes, if `stillStoredRefusal` is changed as `deferred.md` asks.** The question gives the rows a route (`--rename Role.A:Role.V`, `--rename Role.A:Role.N` or `--delete Role.A`). The first of these is refused today, because `stillStoredRefusal` counts `N` as a holder of `"a"` though the origin has no `N`. The rows that hold `"a"` are `A`'s, which the statement moves, so the refusal must skip a holder the origin enum does not have, in both families. Without that change, the question would offer a rename that is refused, which is the fault item 8 already reports for `Bug:Defect`.

**Item 3 (stale snapshot): no.** The check report says item 2's fix "would also have stopped this run". It would not. In step 2 the origin is the stale snapshot `{ OPEN, CANCELLED = "cancelled" }` and the destination is `{ OPEN, CANCELLED = "c2", VOIDED = "cancelled" }`. `CANCELLED` is paired by its coordinate and changes value; `VOIDED` is new and takes the value `CANCELLED` gives up. No member is removed, so this rule does not apply; ADR 324 plans it on purpose ("A new member may take a value an existing member gives up"). The fault is the stale snapshot. It also gets worse with this slice: see open question 1.

## Requirements

1. On PostgreSQL, SQLite and MongoDB, under `migration plan` and `db update`, an origin model that no statement or coordinate pairs, whose table or collection the destination keeps for another model, is a data-loss subject of kind `model`, answered by `--delete` or `--rename`.
2. The same for an origin enum member that no statement or coordinate pairs, whose stored value the destination enum still stores under another member.
3. `--delete` of such a model empties its rows or documents before anything else in the plan touches that table or collection; `--delete` of such a member removes its stored value, as for any removal.
4. `--rename` to the new model or member keeps the data and plans what a rename statement plans today.
5. MongoDB `modelPairOf` no longer returns a pair `by: 'storage'` for root models. Every reader of it (`destinationModelOf`, `destinationKeepsModel`, `sharesCollectionInDestination`, `originModelOf`, `arrivalOf`, type changes, fills, variant planning) is checked for the change, and `mongo-unanswered-changes.ts`'s private `destinationModelOf` is reconciled with the shared one (deferred entry "The refusal that lists unanswered MongoDB changes pairs models by a narrower rule").
6. `stillStoredRefusal` in both families skips a holder the origin enum does not have.
7. No question offers a rename the planner then refuses.
8. Framework domain unchanged: no type or interface in `packages/1-framework` outside the CLI package changes. If a requirement needs one, the work stops and says so.

## Non-goals

- Fixing the stale snapshot in general (item 3, TML-3720), except as open question 1 requires.
- Planning a kept model's move into a removed model's table. ADR 324 refuses it as a takeover with a two-plan route; unchanged.
- Field takeovers, unless open question 7 adds them.
- Value objects: their fields take no `@map`, so a new field cannot take a removed field's key under another name.
- MySQL, which plans no renames and refuses every statement.
- Storage that is not `managed` on both sides: planned as today.
- Without an origin contract: nothing is known to be removed, so nothing changes.

## Acceptance criteria

Each is a planner test and a CLI journey with rows, unless it says otherwise. Run one test file at a time.

1. Model takeover on PostgreSQL, SQLite and MongoDB, with `db update`: no statement is refused with `CLI.CONSENT_REQUIRED` naming `--rename Account:Person` and `--delete Account`; with `--rename`, the rows are read as `Person` afterwards; with `--delete`, `Person` has no rows and the table or collection still exists with `Person`'s shape.
2. The same with `migration plan`, in whatever form open question 2 settles, and a test that shows it.
3. Model takeover where `Person` also adds a column (the storage hash changes): both commands ask, and both answers plan as in criterion 1.
4. Enum takeover (`CANCELLED` to `VOIDED = "cancelled"`) on all three databases: the question; `--rename` keeps the rows; `--delete` sets them to NULL in an optional column, and stops the apply at the precheck with the rename advice in a required column.
5. `Role` case on all three databases: `--rename Role.A:Role.V` rewrites the rows to `"v"` and `N` has none; `--rename Role.A:Role.N` keeps them under `N`.
6. MongoDB root model renamed without a statement into the same collection, with a field whose `@map` changes: asked about; `--rename` renames the field with `renameField` and no field question.
7. MongoDB takeover in a collection another kept root model shares: the outcome open question 5 settles, with a test.
8. A run after a takeover answered with `--rename` does not ask again (open question 1).
9. No `MIGRATION.PLANNING_FAILED` from this slice offers a rename that is then refused: a test follows each offered flag.
10. `git diff` of `packages/1-framework` shows only the CLI package, and nothing in it names a family or target.

## Upgrade note

One fragment per pull request, carrying:

1. A change that removes a model or enum value and adds another stored the same way (the same table, collection or stored value) now asks about the removed one. To keep its data, as before, pass `--rename Old:New` (`--rename Account:Person`, `--rename Status.CANCELLED:Status.VOIDED`). To let the data go, pass `--delete`.
2. On MongoDB, a root model renamed in the contract source without a statement, in the same collection, used to be matched with its new name silently. It is now asked about; pass `--rename`. With the statement, a field whose `@map` changes is now renamed instead of being removed and asked about.
3. `--rename Role.A:Role.V` is no longer refused when a new member stores `A`'s old value.
4. Whatever open questions 1, 2 and 3 change for users (snapshot behaviour, `migration plan` with an unchanged storage hash, MongoDB variants).

## Records to update

- **ADR 324:** the pairing table (MongoDB "else the same storage" for root models), the paragraph "On MongoDB a root model paired only by the same storage…", and, if open question 8 goes as recommended, the sentence on a member that takes a removed member's value.
- **Migration System subsystem doc:** the enum paragraph ("The value of a member the destination removes, with no statement and with no other member storing it, is removed"), the MongoDB variant and root-model pairing sentences, and "Stored-name changes".
- **`deferred.md`:** the two entries this closes, the round 4 probe Q1 note, and the narrower-rule entry.
- `docs/reference/error-reference.md` and `skills/prisma-8/references/migrations.md` where they describe these cases.

## Delivery

Two pull requests against `main`:

1. **PostgreSQL and SQLite, and the CLI:** requirements 1 to 4, 6 and 7 for the SQL targets; the snapshot replacement (decision 1) and `migration plan` (decision 2) in the CLI package; decisions 4, 6, 7 and 8; ADR 324 and the Migration System doc for these.
2. **MongoDB:** requirements 1 to 7 for MongoDB; decisions 3 and 5.

## Decisions

We take the recommendation of each question below. Each is our best judgment and open to challenge on evidence found while building.


1. **The stale snapshot makes the question repeat, and makes the repeat dangerous. This slice needs item 3's fix, or it is unsafe.** A pure takeover keeps the storage hash, and `writeContractSnapshot` keeps an existing snapshot under a hash by default (`contract-snapshot-store.ts`, `whenPresent: 'keep'`). So after `db update --rename Account:Person`, the snapshot for that hash still says `Account`, and every later `db update` (the planner runs even when the hash is unchanged, as item 2's second run shows) asks about `Account` again. A user or agent who answers that repeat with `--delete Account` deletes `Person`'s rows. For enums, `--delete Status.CANCELLED` on the repeat nulls `VOIDED`'s rows. Today's silent behaviour is safer than that. **Recommendation:** in the same slice, make a run that applies a statement or a takeover answer replace the snapshot under the unchanged hash with the destination contract (`whenPresent: 'replace'`), in both commands. This is the smallest form of item 3's fix that `check-report.md` names; its risk to older migrations' types (TML-3720) must be checked, and it would close item 3 too. If that is not wanted, the slice should wait for TML-3720.

   **Built as:** narrower than recommended. A run replaces the snapshot of a storage only when it answered every question a plan from that snapshot asks, or when that plan asks none and changes nothing; a run that answers nothing keeps it and says so, and so does a run that cannot make that plan. See [ADR 240](../../../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md), "An entry is the contract whose questions were last answered at its storage".
2. **`migration plan` never reaches the planner for a pure takeover.** It returns `noOp` when the origin and destination storage hashes are equal and no statement is given (`migration-plan.ts`, line 787), so it can never ask. And a `--delete` answer would be a migration from a hash to the same hash, which `db migrate` refuses as a no-op self-edge (`deferred.md`, "A hand-written migration with only data rewrites is refused…"). The 2026-11-19 direction on identical swaps keeps that shortcut but says asking is the acceptable result. **Recommendation:** when the hashes are equal, `migration plan` compares the origin snapshot with the destination and, on a takeover, refuses instead of reporting no change: `--rename Account:Person` is accepted and writes no migration (the data already reads as `Person`); `--delete` is refused with a two-migration route (remove `Account` in one migration, add `Person` in the next). When the hash changes, the question is asked as in `db update`. This is a framework CLI change, inside the CLI package.

   **Built as:** `migration plan` plans from the snapshot and asks, offering only the rename. The route for letting the data go is: change the data by hand in each database at the storage, then one `db update --delete <subject>` (for a field, the rename) records the answer and changes nothing more. The Migration System doc, "The same storage", describes it, and ADR 240 says why one answer covers every database.
3. **MongoDB variants are paired by storage too.** `storedAlike` pairs a removed variant with the only new variant of the same collection and discriminator value, and the subsystem doc says "nothing is deleted or asked". SQL asks in the same case. ADR 324 justifies the MongoDB variant pairing because the documents carry the discriminator value, but an enum value is carried by the rows in the same way, and the decision asks about the member. **Recommendation:** stop all pairing by storage on MongoDB, variants included, so both families agree and `by: 'storage'` goes away. It adds one line to the upgrade note.
4. **Which operation `--delete` of a SQL model takeover plans.** `deleteRows` today takes a column and a value (the discriminator). Two choices: delete every row and keep the table, or drop the table and create it again. Dropping fails on PostgreSQL while another table's foreign key references it, and re-adding that key fails while its rows point at deleted rows. Deleting rows follows each referencing key's `ON DELETE`, as variant deletes already do, and leaves the storage diff as it is. **Recommendation:** delete every row, as a form of `deleteRows` with no filter on both SQL targets. On SQLite the runner turns foreign keys off, so a referencing row fails the apply at `PRAGMA foreign_key_check`; the question says so, as it does for variant deletes. This is a target operation change, not a framework one.
5. **A MongoDB takeover in a collection another kept root model shares.** Root documents hold nothing that names their model, so `deleteDocuments` cannot select `Account`'s documents. **Recommendation:** refuse `--delete` there, with a route (remove `Account` and its documents by hand, or in an earlier change), and allow `--rename`.
6. **What the question offers for a model.** `renameForm` in `plan-questions.ts` offers a model rename only to the one new variant of the same base; for a root model it prints `<new name>`. For enum members it already offers the only new member. **Recommendation:** offer the one new model no rename names when there is exactly one, else `<new name>`, which matches the enum and field forms. The open "the error suggests a rename target" question in `plan.md` applies here as it does to them.
7. **Fields have the same fault, and the decision does not name them.** A removed field and a new field of the same model that `@map` to the same column or key (`nick @map("n")` removed, `alias @map("n")` added) are paired by nothing; the column is kept by name and its values read as `alias`, with no question. I found this by reading `fieldRenamesOf` and the column diff, not by running it. **Recommendation:** confirm with a probe, and if it holds, include fields in this slice under the same rule, since the upgrade note and the reasoning are the same.
8. **A member that keeps its name and takes a removed member's value changes from refused to asked.** Today `origin A = "a", X = "x"`, `destination A = "x"` is refused as a merge, with a two-plan route (ADR 324). The refusal depends on `X` making no change; once `X` is a removal, the merge check no longer finds it. On SQL the plan would then remove `"x"` first (asked about as `Status.X`), then rewrite `"a"` to `"x"`, in one transaction. On MongoDB the overlap check refuses it, as it refuses chains. **Recommendation:** let it fall out on SQL, since nothing merges silently once `X` is asked about, and amend ADR 324's sentence. The alternative is to keep the old refusal explicitly; either way a test must pin the chosen behaviour.
