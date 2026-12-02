# Code review, round 41 — the key-column route after renames, and the published foreign-key-checks hook

**Commit:** `76309e545b` on `gandhi-65/storage-takeover-sql` (prisma/orm#31295), following `wip/storage-takeover/d21-brief.md`. Round 40 covered `d1cad6cde8`. **Spec:** [`../spec.md`](../spec.md). **Pass:** code review (principal-engineer lens). The system design pass is written separately.

**Scope:** `git diff d1cad6cde8 76309e545b` (17 files), against `d01-notes.md` section "Round 41". There is no `.drive/CODE-REVIEW.md` in this repository.

**What I traced:** `keyedColumnRefused`'s new `renamed` names (`CurrentNames.table` and `.column`, and the namespace comparison against `location`, which `planReusedColumn` builds from the current names) into `newKeyValuesRoute`, for a renamed referring table, a renamed referring column, a renamed referring namespace, a referring table in the reused column's own namespace when that namespace is renamed, and a renamed table of the reused column itself. `appliedForeignKey`'s two lookups (`at`, the referring table, and `to`, the referenced table) against which tests reach them. `ForeignKeyChecksOffByHand` from the SQLite and PostgreSQL planners into every sentence `newKeyValuesRoute` and `sentences` build, with and without `check` and `caveat`, and for the case where every key is removed (no caveat, a full stop added). The SQLite texts against what SQLite does with `PRAGMA foreign_keys` and `foreign_key_check`. The journey changes K1.06 and K2.03. The renamed CLI helpers at each call site. The family `api.txt`, the `planStatements` break record, the extension upgrade note, `api-section.md` and `messages.md` section 2.4.

**Checks run** (under the machine lock; logs in `wip/storage-takeover/logs/r41-review-*.log`): family `statement-planning.reused-storage`: 47 passed. SQLite journey file `reused-storage.sqlite.e2e`, filtered to the key-column journeys (`-t key`): 2 passed, 32 skipped; this runs the new whole SQLite text in K1.03 and the new K1.06 assertion. `check-api-section.mjs` against the merge base with `origin/main` (`13ac47d1ea`): 53 names, ok. `git grep` finds no remaining `ForeignKeyChecksByHand`, `foreignKeyChecksByHand` or `enforcedWhen` outside `wip/`. I did not run the PostgreSQL journeys, the CLI tests, the target planner tests, typecheck or the API scripts; their results are the author's.

## Summary

Every round 40 finding is fixed, and I found no untrue message: the route names the referring tables and columns as the run leaves them, on both databases, and the published hook now returns only statements and whole sentences, with the family writing every word around them. One gap remains in the tests: the referenced side of the renamed-key lookup (the reused column's own table or namespace renamed in the same change) is reached by no test, so it could break and turn the route into "change the values yourself" while a foreign key still stops the change (F01). The rest are small: the upgrade note says when to return `undefined` differently from the interface doc, a duplicate of an existing helper, and a stray blank line.

## What looks solid

- **The route names what the user will find.** Each referring entry now carries the names `CurrentNames` gives after the plan's renames, and only the route uses them; the sentence that explains why the column cannot be dropped keeps the names the database has now. The namespace is compared with `location.namespaceId`, which is also a current name, so a referring table in the reused column's own namespace stays unqualified when that namespace is renamed. On SQLite the plan applies table and column renames with `ALTER TABLE … RENAME`, so `articles.writer_id` exists when the user types the `UPDATE`.
- **The rename tests can fail.** The first new test renames the referring table and its column together (`posts.author_id` to `articles.writer_id`). If the route used the origin names it would print `posts`/`author_id`; if `appliedForeignKey` used the identity for the referring table or column it would find no key at `articles` and print "change the values in column "id" yourself". Either fails the whole-text `toBe`. The second renames the referring namespace (`blog` to `journal`) and fails if either the route or the lookup keeps `blog`. The notes report both red before the fix and red again with the identity planted.
- **The hook's shape no longer depends on the target's grammar.** `ForeignKeyChecksOffByHand` holds `off`, `on`, `check` (`| undefined`) and `caveat` (whole sentences, `| undefined`). The family writes "turn foreign key checks off with …", "turn them on again with …", "run …, which lists every row that refers to no row", "With foreign key checks on, …" and "With foreign key checks off, …"; "them" now always points at the family's own words. `sentences` adds a full stop to each of the family's lines and appends the caveat unchanged, so every form ends with exactly one full stop, and the "every key removed" form adds its own and carries no caveat, which is right because no foreign key is left to turn off.
- **The SQLite text is true.** `PRAGMA foreign_keys = OFF`, the changes, `PRAGMA foreign_keys = ON`, `PRAGMA foreign_key_check`, then "SQLite starts each connection with foreign key checks off, and ignores `PRAGMA foreign_keys` inside a transaction." Both clauses of the caveat match SQLite's documented behaviour; moving the transaction warning from the first step to the caveat loses nothing a user needs. K1.03 asserts the whole SQLite text, and K1.06 now asserts `FOREIGN KEY constraint failed`, so it proves the key, not any error, stops the change.
- **New row for a target with no check statement and no caveat.** It asserts the step list ends "and turn them on again with `CHECKS ON`" and that no caveat sentence follows, which covers both `undefined` branches.
- **The docs agree in the code.** The interface doc and the property doc both say a target supplies the statements when turning checks off is the route it gives users, and `undefined` when the route is to drop and add each key.
- **K2.03 asserts the whole label list** with `toEqual`, so a changed or extra next action fails it.
- **API records agree with the export.** `api.txt` lists `ForeignKeyChecksOffByHand` with `caveat: string | undefined`, `check: string | undefined`, `off: string`, `on: string`, and `StatementPlanningTarget`'s `foreignKeyChecksOffByHand`. The old name was never released (it was added in this pull request), so the rename needs no break record; the `planStatements` record's fingerprint is recomputed and its reason names the new property. The upgrade note and `api-section.md` describe the hook with the same four fields and the same two target values, and `check-api-section.mjs` passes. `messages.md` section 2.4 shows the current SQLite text and the renamed-table example.

## Findings

### F01. The renamed-key lookup on the referenced side has no test

**Location:** `packages/2-sql-family/9-family/src/core/migrations/statement-planning.ts`, `appliedForeignKey`, lines 1347–1361 (`const to = current.table(target)` and `columnsOf(target, foreignKey.target.columns)`); tests in `packages/2-sql-family/9-family/test/statement-planning.reused-storage.test.ts`, describe block "a new field stored in a key column of a field the change removes".

**Issue:** `appliedForeignKey` maps both ends of the key through the plan's renames. This round's tests cover the referring end (`at`): table, column and namespace. Nothing renames the referenced end, the table or namespace of the reused column itself. That case is reachable: `planReusedColumn` looks the reused column up through `#current`, so a change that maps `User` from `users` to `accounts` and replaces `User.id` with `User.userId` stored in `id` reaches `keyedColumnRefused`. The destination's key from `posts` then targets `accounts`. If `to` were the identity (or the referenced table were looked up under its origin name), the lookup would find no key, the route would read "change the values in column "id" yourself.", and a user following it on PostgreSQL would have the `UPDATE` refused by the key the run kept. No test would notice: none of the 47 family tests renames the referenced table, and the journeys do not either. This is the same class of gap round 40 raised for the referring end.

**Suggestion:** add one whole-text row where the reused column's table is renamed in the same change (the `users` to `accounts` case above), and, if cheap, one where its namespace is renamed. Each should assert the route still names the foreign key of `posts`. Plant `const to = target` to see them fail.

### F02. Smaller points

- **The upgrade note says when to return `undefined` differently from the interface.** `upgrade-instructions/pending/sql-reused-storage/extension/instructions.md`: "Set it to `undefined` if the user can drop each such foreign key and add it again". The interface and property docs say `undefined` when that is the route the target gives users. For a database that can do both (MySQL can drop and add a key, and has `SET FOREIGN_KEY_CHECKS = 0`), the note tells its author both to return the statements and to return `undefined`. Write "if the route you give users is to drop each such foreign key and add it again", as the property doc does.
- **The qualified table name duplicates `tableText`.** `keyedColumnRefused`, lines 1284–1288, writes `renamed.namespaceId === location.namespaceId ? renamed.table : \`${renamed.namespaceId}.${renamed.table}\``, which is `tableText(renamed, location.namespaceId)` (line 377) exactly. Use the helper, so the route and the other messages that name a table in another namespace cannot drift apart.
- **A blank line now separates the SQLite planner's doc comment from its class.** `packages/3-targets/sqlite/1-target/src/core/migrations/planner.ts`, line 142: moving the constant left the empty line behind, between the comment's `*/` and `export class SqliteMigrationPlanner`. On `main` there is none. Remove it so the comment sits directly on the class, as `.agents/rules/jsdoc-line-width.mdc` asks.

## Deferred (out of scope)

- Carried from round 40: the route when the destination keeps a key but changes what it refers to; the engine does not substitute `{bin}` in `meta`; `db init` drops the conflicts' own advice; `storeOriginSnapshotSteps(...).replaceAll('{bin}', 'prisma')`; `ENTITY_WORDS`' key type; the toolchain record for `generateFieldTypeOverridesMap`; `migration plan` writing its package before the snapshot; `renameForm` taking a name from statement text; `temporaryValueText` reading SQL literal syntax in the CLI. None changed in this commit.

## Considered and not raised

- **One message uses two sets of names.** "Column "author_id" of table "posts" refers to column "id"" and then "drop the foreign key of column "writer_id" of table "articles"". The first describes the database now, the second the database after the run, and the user wrote the rename that links them. Not misleading.
- **A table in another namespace is written `"journal.posts"`, inside one pair of quotes.** That is how every message in this file names such a table (`tableText`, `qualifiedTable`), and this commit did not change it. A user who copied it into SQL as one quoted name would get "no such table" or "relation does not exist", not a wrong change.
- **A referring column replaced by a new field, rather than renamed.** `current.column` returns the origin name, the lookup finds no key, and the key is left out of the route. The removed field is asked about on its own, and the run drops its column, so no key from it remains to stop the change.
- **A referring table the change removes.** The lookup finds no table in the destination and leaves the key out; the run drops the table, so "change the values yourself" is true.
- **"SQLite starts each connection with foreign key checks off".** True of SQLite and of the `sqlite3` shell; drivers that turn checks on do not make the route wrong, because it turns them off itself. Round 40 considered this too.
- **The renamed CLI helpers.** `migrationPlanFlagsAmong` (printed flags) and `migrationPlanFlagsOfStatements` (typed statements) are renamed at all five call sites with no change in behaviour; `git grep` finds no use of the old names.

## Already addressed

| Finding | Status | Where fixed |
| --- | --- | --- |
| R40 F01 (code): the lookup of the applied foreign key under renamed names had no test | Fixed for the referring table, column and namespace: two whole-text rows, both red with the identity planted (author's report; I traced why each fails). The referenced side is still untested (F01) | `76309e545b` |
| R40 F02 (code) / R40 system design 1: the route, followed after the run, named the referring table and column by their old names | Fixed: the route uses `CurrentNames`; the explanatory sentence keeps the current database's names; asserted whole | `76309e545b` |
| R40 F03: the SQLite planner's class doc comment was orphaned | Fixed: the constant moved above the comment; a blank line remains (F02) | `76309e545b` |
| R40 F03: `CONTRACT_SNAPSHOT_IS`'s doc comment was one 128-character line | Fixed: wrapped within 100 | `76309e545b` |
| R40 F03 / system design 3b: K1.06 accepted any error | Fixed: asserts `FOREIGN KEY constraint failed`; passes | `76309e545b` |
| R40 F03 / system design 3c: the error reference sentence read out of order | Fixed: "including a route the cause's fix offers" follows "whichever route deletes it", and the repeat is its own sentence | `76309e545b` |
| R40 system design 2: the hook passed sentence pieces whose grammar the family depended on | Fixed: `off`, `on`, `check` are statements, `caveat` whole sentences; the family writes the rest | `76309e545b` |
| R40 system design 2: the name read as "checking foreign keys by hand" | Fixed: `ForeignKeyChecksOffByHand`, `foreignKeyChecksOffByHand` | `76309e545b` |
| R40 system design 2: the interface doc and the property doc disagreed on when a target supplies it | Fixed in the code; the upgrade note still differs (F02) | `76309e545b` |
| R40 system design 3a: two helper names that did not say which input each takes | Fixed: `migrationPlanFlagsAmong`, `migrationPlanFlagsOfStatements` | `76309e545b` |
| R40 system design 3b: K2.03 asserted a fragment | Fixed: whole label list with `toEqual` | `76309e545b` |

## Acceptance-criteria verification

Only the criteria this commit touches. The others keep their earlier verdicts.

| AC | Verdict | Detail |
| --- | --- | --- |
| AC9: no planning refusal from this slice offers a rename that is then refused | **PASS** | The key-column refusal still offers only `--rename User.id:User.userId`; K1 and K2 assert the whole refusal and then apply with that rename. The by-hand route after it now names tables and columns as that run leaves them, asserted whole in the family tests for a renamed referring table, column and namespace; on SQLite K1.06 and K1.07 run the route as written. F01 concerns a missing test of the referenced side, not the offered flag. |
| AC10: `packages/1-framework` changes only in the CLI, naming no family or target | **PASS** | The changed files under `packages/1-framework` are `cli-errors.ts`, `keep-data-edit-advice.ts`, `planning-refused-error.ts`, `printed-command.ts` and `runner-failure-advice.ts`, all in `3-tooling/cli`, and the changes are two function renames and a doc comment. None names a family or target. The author reports `lint:deps` and `lint:ratchets` passing; I did not re-run them. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 2 | AC9, AC10 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |
