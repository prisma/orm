# Code review, round 42 — round 41's findings

**Commit:** `b7d17dec63` on `gandhi-65/storage-takeover-sql` (prisma/orm#31295). Round 41 covered `76309e545b`. **Spec:** [`../spec.md`](../spec.md). **Pass:** code review (principal-engineer lens). The system design pass is [`merge-r42-system-design-review.md`](merge-r42-system-design-review.md); I do not repeat its points.

**Scope:** `git diff 76309e545b b7d17dec63` (one commit, 5 files): two family test rows, `keyedColumnRefused` in the family's statement planning, a blank line in the SQLite planner, the extension upgrade note, and one sentence of the reused-storage paragraph in the Migration System doc. There is no `.drive/CODE-REVIEW.md` in this repository.

**What I traced:** how the two new rows reach `keyedColumnRefused`: the table rename no statement asks for (`planTableChange`) and the namespace rename statement run before the reused column is planned, the fake target's `apply` moving its tables so `planReusedColumn` finds the column under the new name, and `#current` / `#currentColumn` feeding `CurrentNames`. `appliedForeignKey`'s `at`, `to` and `columnsOf` lookups, and what each row would print if `to` returned the origin name. `tableText` against the expression it replaced. The doc sentence and the upgrade note against `newKeyValuesRoute`, the `ForeignKeyChecksOffByHand` interface and property docs, `SQLITE_FOREIGN_KEY_CHECKS_OFF_BY_HAND` and the PostgreSQL planner's `foreignKeyChecksOffByHand: undefined`.

**Checks run** (under the machine lock; log in `wip/storage-takeover/logs/r42-review-family.log`): family `statement-planning.reused-storage`: 49 passed. Nothing else; this commit touches no journey, CLI or target test.

## Summary

Every round 41 code finding is fixed, and I found no defect. The two new rows would fail if the referenced-side lookup kept the origin name: each would print "change the values in column "id" yourself." in place of the drop-and-add route. The doc sentence and the upgrade note are true against the code. One small gap remains in the same class as round 41's F01: a renamed referenced column, reachable only in a composite foreign key, is still reached by no test (F01).

## What looks solid

- **The table row reaches the referenced-side lookup, and fails without it.** `User` moves from `users` to `accounts` with no statement, so `planTableChange` records `app.users` as `app.accounts` and the fake target's `apply` moves its table. `planReusedColumn` then finds `id` in `app.accounts` and calls `keyedColumnRefused`. The origin key of `posts` targets `app.users`, so it is found as referring. In `appliedForeignKey`, `at` is `app.posts` (not renamed) and `to = current.table(app.users)` is `app.accounts`, which matches the destination key `author_id → accounts(id)`. If `to` were the identity, the lookup would compare `"users"` with the destination's `"accounts"`, find no key, leave `applied` empty, and the `why` would end `in each database you run it against, change the values in column "id" yourself.` instead of `make these changes yourself, in this order: drop the foreign key of column "author_id" of table "posts", …`. The whole-text `toBe` fails on that.
- **The namespace row does the same for a renamed namespace.** `renameNamespace('app', 'main')` runs first; the fake target moves `app.users` to `main.users`, and `#current` maps namespace `app` to `main`. The origin key of `blog.posts` targets `app.users`; `to` becomes `main.users` and matches the destination key into `main.users`. With `to` the identity, the lookup compares namespace `app` with `main`, finds none, and the row prints "change the values in column "id" yourself." in place of the route naming `column "author_id" of table "blog.posts"`. The table name in the route is `tableText(blog.posts, "main")`, so it is qualified, as asserted.
- **A lookup against the origin contract is caught elsewhere.** Both new rows would also pass if `appliedForeignKey` searched the origin contract with origin names, since the origin still has the key. The existing row "leaves out of the by-hand change a foreign key the contract removes" fails in that case, so the class is covered.
- **`tableText` is an exact replacement.** `tableText(renamed, location.namespaceId)` returns `renamed.table` when the namespaces match and `namespace.table` otherwise, which is what the removed expression did. The route and the other messages now share one way of naming a table in another namespace. (The origin-side `table` two lines above still repeats it by hand; the system design pass raised that.)
- **The SQLite planner's comment sits on its class again.** The blank line between `*/` and `export class SqliteMigrationPlanner` is gone.
- **The upgrade note now gives one condition for each value.** "Your target chooses the route it gives users", then statements "When that route is to turn foreign key checks off", and `undefined` "When the route you give users is to drop each such foreign key and add it again". That matches the property doc. The four fields, their `undefined` cases, the full-stop rule for `caveat`, and the SQLite and PostgreSQL values match the interface and both planners.
- **The doc sentence is true.** The route names referring tables and columns through `renamed`, built from `CurrentNames`; with no hook it drops the keys and adds them again; with the hook (SQLite only) it turns checks off and on around the change. The system design pass notes two places where the summary is narrower than the code (keys set to set null or set default are dropped too, and when every key cascades the SQLite route keeps checks on) and that the sentence breaks the "So is" that follows; I agree and do not repeat them.

## Findings

### F01. A renamed referenced column has no test (smaller point)

**Location:** `packages/2-sql-family/9-family/src/core/migrations/statement-planning.ts`, `appliedForeignKey`, lines 1347–1360 (`columnsOf(target, foreignKey.target.columns)`); tests in `packages/2-sql-family/9-family/test/statement-planning.reused-storage.test.ts`, describe block "a new field stored in a key column of a field the change removes".

**Issue:** The referenced side of the lookup maps three things through the plan's renames: the table, the namespace and the referenced columns. This commit tests the first two. The third can differ only in a composite key, because the reused column itself keeps its name. Example: `posts(tenant_id, author_id)` refers to `users(tenant, id)`, the change maps `tenant` to column `org` and replaces `User.id` with `User.userId` stored in `id`. Column renames run before reused columns are planned, so the destination key refers to `users(org, id)`, and `columnsOf(target, …)` turns `["tenant", "id"]` into `["org", "id"]` to match it. If that mapping were dropped (for example `foreignKey.target.columns` compared directly), the lookup would find no key and the route would say "change the values in column "id" yourself."; on PostgreSQL the user's `UPDATE` would then be refused by the key the run kept. The code is right today; every key in this file is single-column, so no test would notice a regression. The failure would be loud (an error, no lost data), which is why this is a small point.

**Suggestion:** add one whole-text row with that composite key and the `tenant` column renamed, asserting the route drops and adds the foreign key of `posts`. Plant `columnsOf(target, …)` as the identity to see it fail.

## Deferred (out of scope)

- Carried from round 41, none changed by this commit: the route when the destination keeps a key but changes what it refers to; the engine does not substitute `{bin}` in `meta`; `db init` drops the conflicts' own advice; `storeOriginSnapshotSteps(...).replaceAll('{bin}', 'prisma')`; `ENTITY_WORDS`' key type; the toolchain record for `generateFieldTypeOverridesMap`; `migration plan` writing its package before the snapshot; `renameForm` taking a name from statement text; `temporaryValueText` reading SQL literal syntax in the CLI.

## Considered and not raised

- **The note's "drop each such foreign key" when some keys cascade.** The route drops only the keys that do not cascade on update. A target author deciding between the two values is not misled by this: either way the family words the route. The system design pass covers the same narrowing in the doc.
- **The new rows do not rename the referring table.** `at` is the identity in both, so they do not test it; round 41's two rows do, and still pass.
- **The first new row's test name says "the table of the column it references".** It renames the referenced table, which is what the name says.

## Already addressed

| Finding | Status | Where fixed |
| --- | --- | --- |
| R41 F01: the renamed-key lookup on the referenced side had no test | Fixed for the referenced table and namespace: two whole-text rows; each prints "change the values in column "id" yourself." with `to` as the identity (traced above). A renamed referenced column in a composite key is still untested (F01) | `b7d17dec63` |
| R41 F02: the upgrade note said when to return `undefined` differently from the interface | Fixed: one condition per value, matching the property doc | `b7d17dec63` |
| R41 F02: the referring table's qualified name repeated `tableText` | Fixed: `tableText(renamed, location.namespaceId)`, same output | `b7d17dec63` |
| R41 F02: a blank line between the SQLite planner's doc comment and its class | Fixed | `b7d17dec63` |

## Acceptance-criteria verification

Only the criteria this commit touches. The others keep their earlier verdicts.

| AC | Verdict | Detail |
| --- | --- | --- |
| AC9: no planning refusal from this slice offers a rename that is then refused | **PASS** | The key-column refusal still offers only `--rename User.id:User.userId` (asserted whole in both new rows) and K1 and K2 apply with it, as in round 41. The new rows add evidence that the by-hand route after it is the right one when the reused column's table or namespace is renamed in the same change. F01 is a missing test of another rename, not an offered flag. |
| AC10: `packages/1-framework` changes only in the CLI, naming no family or target | **PASS** | This commit changes no file under `packages/1-framework`. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 2 | AC9, AC10 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |
