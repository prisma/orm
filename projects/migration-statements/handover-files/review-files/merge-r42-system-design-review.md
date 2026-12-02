# System design review, round 42 — round 41's smaller points

**Commit:** `b7d17dec63`, on `gandhi-65/storage-takeover-sql` (prisma/orm#31295). Range: `git diff 76309e545b b7d17dec63` (one commit, 5 files). Round 41 covered `76309e545b`. **Spec:** [`../spec.md`](../spec.md). **Pass:** architect.

**Read for this review:**

- `git diff 76309e545b b7d17dec63` in full: `keyedColumnRefused` in the family's statement planning, two new family test rows, the SQLite planner's blank line, the extension upgrade note and the reused-storage paragraph of the Migration System doc.
- [`merge-r41-system-design-review.md`](merge-r41-system-design-review.md) and [`merge-r41-code-review.md`](merge-r41-code-review.md).
- To check the doc and the note against the code at `b7d17dec63`: `keyedColumnRefused`, `appliedForeignKey`, `newKeyValuesRoute`, `tableText`, the `ForeignKeyChecksOffByHand` interface and the `StatementPlanningTarget.foreignKeyChecksOffByHand` property doc, the SQLite constant `SQLITE_FOREIGN_KEY_CHECKS_OFF_BY_HAND`, and the PostgreSQL planner's `foreignKeyChecksOffByHand: undefined`.
- There is no `.drive/CODE-REVIEW.md` in this repository.
- Ran `pnpm test test/statement-planning.reused-storage.test.ts` in `packages/2-sql-family/9-family`: 49 tests pass.

## Verdict

Every round 41 finding, from both passes, is fixed. I found no defect: no untrue message, no wrong behaviour and no wrong boundary. The new doc sentence and the reworded upgrade note are true against the code. The commit adds no new name, type or dependency.

The smaller points are that the new doc sentence breaks the "So is" that follows it, that it describes the route a little more narrowly than the code builds it, and that one table name in `keyedColumnRefused` still repeats `tableText` by hand.

## Round 41 findings

### System-design findings

| Finding | Verdict | Evidence |
| --- | --- | --- |
| 1: the upgrade note gave two conditions that can both hold | **Fixed** | The note now says "Your target chooses the route it gives users", then "When that route is to turn foreign key checks off, return a `ForeignKeyChecksOffByHand`" and "When the route you give users is to drop each such foreign key and add it again, set it to `undefined`". That matches the property doc ("when that is the route the target gives users … `undefined` when the route is to drop each such foreign key and add it again"). A database that allows both, such as MySQL, now gets one instruction. The SQLite and PostgreSQL values the note gives match the code. |
| 2: the Migration System doc did not mention the by-hand route or the hook | **Fixed**; see smaller points 1 and 2 | One sentence after "is refused before any question" says the refusal gives a by-hand route, names each referring table and column as the change leaves them, and names `foreignKeyChecksOffByHand` as the target's part, with SQLite as the target that supplies it. |
| 3: a blank line between the SQLite planner's doc comment and its class | **Fixed** | The line is gone; the comment sits directly on `export class SqliteMigrationPlanner`, as on `main`. |

### Code-review findings (checked from this lens)

| Finding | Verdict | Evidence |
| --- | --- | --- |
| F01: the renamed-key lookup on the referenced side had no test | **Fixed** | Two whole-text rows. In the first, `User` moves from `users` to `accounts` with no statement and `Post`'s key follows it. In the second, namespace `app` becomes `main` by statement, and `blog.posts` keeps its key into `users`. Each asserts that the route drops and adds the key of `posts`. `appliedForeignKey` finds the destination key by `to = current.table(target)`; with `to = target` the lookup would search for a key into `users` (or `app.users`), find none, and the route would read "change the values in column "id" yourself.", so both rows would fail. |
| F02: the upgrade note's `undefined` condition | **Fixed** | As finding 1. |
| F02: the qualified referring table repeated `tableText` | **Fixed**; see smaller point 3 | `renamed.table` is now `tableText(renamed, location.namespaceId)`. |
| F02: the SQLite blank line | **Fixed** | As finding 3. |

## Is the new doc sentence true?

The sentence: "Its refusal also gives a by-hand route to new values, naming each referring table and column as the change leaves them: drop each foreign key that would stop the change and add it again after, or, on a target that supplies the statements through `foreignKeyChecksOffByHand` (SQLite), turn foreign key checks off and on again around the change."

- **Names as the change leaves them.** True. The route reads only `renamed`, built from `current.table(origin)` and `current.column(origin, source)`, and the reused column from `location.column`.
- **Drop and add again, without the hook.** True for the common case. The code drops every key that does not cascade on update: those that would stop the change and also those set to set null or set default, which would overwrite the references. See smaller point 2.
- **Checks off and on, with the hook.** True when some key would stop the change. When every key cascades, the SQLite route keeps checks on ("with foreign key checks on (`PRAGMA foreign_keys = ON`), give column … its new values yourself"). See smaller point 2.
- **SQLite supplies it; PostgreSQL does not.** True: `SQLITE_FOREIGN_KEY_CHECKS_OFF_BY_HAND` and `foreignKeyChecksOffByHand: undefined`.

Naming SQLite in a subsystem doc follows the rest of the paragraph, which names PostgreSQL and SQLite throughout. The family code still reads a property and never a target name.

## Smaller points

1. **The new sentence breaks "So is".** The paragraph read "A reused column that is a primary key or that a foreign key references is refused before any question, … So is a reused column that a policy … uses". The new sentence now sits between them, so "So is" follows "Its refusal also gives a by-hand route", whose verb is "gives". A reader has to go back two sentences to find what "So is" means. Move the new sentence after the run of refusals, or start the next one with "A reused column that a policy … uses is refused too".
2. **The doc describes the route a little more narrowly than the code builds it.** "Drop each foreign key that would stop the change" leaves out keys set to set null or set default, which the route also drops because they would overwrite the references. "Turn foreign key checks off and on again around the change" does not hold when every key cascades: then the SQLite route keeps checks on. A target author who reads only the doc could think the hook is used on every key-column refusal. Optional: "drop each foreign key that does not cascade the new values and add it again after, or, … turn foreign key checks off and on again around the change when a key would stop it". The messages themselves are true and tested; this is only the doc's summary.
3. **The origin-side table name in `keyedColumnRefused` still repeats `tableText` by hand.** The same entry's `table` is `otherNamespaceId === namespaceId ? name : \`${otherNamespaceId}.${name}\``, which is `tableText(origin, namespaceId)`, with `origin` declared two lines above. Round 41 named this class (a table name in another namespace written by hand, which can drift from the other messages), and the repository rule is to fix every instance of a class in one round. Use the helper here too.

## Considered and not raised

- **The upgrade note lists SQLite's statements but not its caveat.** The note says what `caveat` is for, and the SQLite target shows the value. Unchanged by this commit, and not misleading.
- **The namespace-rename row's summary names the origin column of `blog.posts` and the route the same.** `posts` is not renamed in that row, so both names agree. The split between the earlier sentence (database now) and the route (database after the run) was covered in round 41.
- **"Since the drop would fail; On SQLite …"** in the same paragraph has a capital after a semicolon. It predates this commit.
