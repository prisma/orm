# System design review, round 41 — route names after the change, and the foreign key checks hook as statements

**Commit:** `76309e545b` (round 41's fixes, following `wip/storage-takeover/d21-brief.md`), on `gandhi-65/storage-takeover-sql` (prisma/orm#31295). Range: `git diff d1cad6cde8 76309e545b` (one commit, 17 files). Round 40 covered `d1cad6cde8`. **Spec:** [`../spec.md`](../spec.md). **Pass:** architect.

**Read for this review:**

- `git diff d1cad6cde8 76309e545b` in full: the family's statement planning, both target planners, the CLI helper renames, the family and journey tests, the API list, the break record, the extension upgrade note and the error reference.
- `wip/storage-takeover/d21-brief.md`; `wip/storage-takeover/d01-notes.md` section "Round 41"; `wip/storage-takeover/api-section.md`; `wip/storage-takeover/messages.md` section 2.4.
- [`merge-r40-system-design-review.md`](merge-r40-system-design-review.md) and [`merge-r40-code-review.md`](merge-r40-code-review.md).
- To check the route against what runs: `planReusedColumn` (how `location` is built from `#current` and `#currentColumn`), `#current`, `#currentColumn`, `CurrentNames`, `keyedColumnRefused`, `appliedForeignKey`, `newKeyValuesRoute`, and `TableRenameByHand` as the precedent for target-supplied by-hand text.
- Design docs: the repository `AGENTS.md`/`CLAUDE.md` (no branching on target, never change the framework domain, required keys typed `| undefined`); `.agents/rules/required-key-undefined-fields.mdc`; the pattern [Adapter SPI for target-specific behaviour](../../../../../docs/architecture%20docs/patterns/adapter-spi.md); the reused-storage paragraph of [Migration System](../../../../../docs/architecture%20docs/subsystems/7.%20Migration%20System.md). There is no `.drive/CODE-REVIEW.md` in this repository.
- Ran `wip/storage-takeover/check-api-section.mjs` against the merge base with `origin/main` (`13ac47d1ea`): 53 names, ok. Searched the repository outside `wip/` and the reviews for `ForeignKeyChecksByHand`, `foreignKeyChecksByHand`, `enforcedWhen`, `migrationPlanStatements` and `migrationPlanStatementFlags`: none left.

## Verdict

Every round 40 finding, from both passes, is fixed. I found no defect: no untrue message, no wrong behaviour and no wrong boundary.

- The key-column route now names each referring table and column as the change leaves them, which is when the user follows it. The sentence that explains why the column cannot be dropped still describes the database as it is. Both are true.
- The published hook is now `ForeignKeyChecksOffByHand`. The target returns only statements and whole sentences, and the family writes every word that joins them. No family sentence depends on the target's grammar any more. The name says what it holds, and it parallels `TableRenameByHand`.
- The API list, the break record, the extension upgrade note and `api-section.md` agree with each other and with the code.

The smaller points are a sentence in the extension upgrade note that gives two conditions which can both hold, a missing line in the Migration System doc, and a stray blank line.

## Round 40 findings

### System-design findings

| Finding | Verdict | Evidence |
| --- | --- | --- |
| 1: the route named the referring table and column by their names before the change | **Fixed** | Each `referencing` entry now carries `renamed`, built from `current.table(origin)` and `current.column(origin, source)`: the same `CurrentNames` that `appliedForeignKey` uses. The route reads only `renamed`. The reused column in the route is `location.column`, which `planReusedColumn` builds from `#currentColumn`. The `roles` and `keeps` sentences still use the origin names, because they describe the database before the run. A referring table is qualified by its namespace when that namespace differs from the reused column's, in the same tense on each side: origin against origin, current against `location`. Two whole-text family rows: `posts.author_id` becomes `articles.writer_id` with no statement, and namespace `blog` becomes `journal` by statement. Each asserts the earlier sentence with the old names and the route with the new ones. `messages.md` 2.4 describes the split. |
| 2: the hook passed the family sentence fragments, and its name read as "checking foreign keys by hand" | **Fixed** | See [the hook](#the-hook-foreignkeychecksoffbyhand) below. |
| 3a: two CLI helpers whose names did not say which input each takes | **Fixed** | `migrationPlanFlagsAmong(flags)` takes printed flags. `migrationPlanFlagsOfStatements(statements)` takes typed statements. Every caller was renamed, and their doc comments say which input each takes. |
| 3b: K1.06 accepted any error; K2.03 used `toContain` | **Fixed** | K1.06 asserts `FOREIGN KEY constraint failed`. K2.03 asserts the whole list of labels with `toEqual`. |
| 3c: the error reference sentence read out of order | **Fixed** | "including a route the cause's fix offers" again follows "whichever route deletes it". The repeat is now its own sentence: "That repeats, beside the deletion, what the message has already said …". |

### Code-review findings (checked from this lens)

| Finding | Verdict | Evidence |
| --- | --- | --- |
| F01: the renamed-key lookup in `appliedForeignKey` had no test | **Fixed** | The two rows above rename the referring table and its column, and the namespace, and each asserts that the key still appears in the route, in whole text. The notes say both rows were red before the fix, and that with the identity mapping planted in the lookup both fail again. |
| F02: the route named old table and column names | **Fixed** | As finding 1. |
| F03: orphaned SQLite doc comment, a 128-character doc line, K1.06, the error reference sentence | **Fixed**; see smaller point 3 | The constant now sits above the planner class's doc comment. `CONTRACT_SNAPSHOT_IS`'s comment is wrapped. K1.06 and the error reference are covered in 3b and 3c above. |

## The hook: `ForeignKeyChecksOffByHand`

**What it is now.** It is a required property of the SQL family's `StatementPlanningTarget`, typed `ForeignKeyChecksOffByHand | undefined`. The interface has four fields:

- `off`: the statement that turns foreign key checks off.
- `on`: the statement that turns them on again.
- `check`: the statement that lists every row that refers to no row, or `undefined`.
- `caveat`: whole sentences, each ending with a full stop, or `undefined`.

SQLite returns `PRAGMA foreign_keys = OFF`, `PRAGMA foreign_keys = ON` and `PRAGMA foreign_key_check`, with the caveat "SQLite starts each connection with foreign key checks off, and ignores `PRAGMA foreign_keys` inside a transaction." PostgreSQL returns `undefined`.

**Who words the message.** The family writes every joining word: "turn foreign key checks off with `…`", "turn them on again with `…`", "run `…`, which lists every row that refers to no row", "with foreign key checks on (`…`)", "With foreign key checks on, …" and "With foreign key checks off, …". "Them" now points back to the family's own words in the step before. The target supplies only statements, which the family puts in backticks, and the caveat, which the family appends as separate sentences after the route. Nothing the family writes depends on how a target phrases anything. This is the same split as `TableRenameByHand`: the target gives SQL, and the family writes the prose around it. A family test covers a target with no `check` and no `caveat`, so `| undefined` on both is exercised, not only declared.

**Boundary.** Whether a user can drop and add one foreign key, and how a session turns checks off, are facts about the database. They belong to the target, and the family's planning target is where the family already asks such questions (`dropColumnCalls`, `columnDependents`). The family reads a property and never a target name, so the rule against branching on the target holds. The only target vocabulary in the change (`PRAGMA`, the SQLite caveat) is in the SQLite target package. "Foreign key checks" is a general SQL idea: SQLite has `foreign_keys` and MySQL has `FOREIGN_KEY_CHECKS`. So that phrase in the family is not target vocabulary. The framework domain is untouched. The only framework-domain files in the diff are CLI helper renames, in the CLI package that earlier rounds already changed.

**Name.** Read cold, `ForeignKeyChecksOffByHand` says "how a user turns foreign key checks off by hand". The interface also holds the statement that turns them on again and the row check. Those follow from turning checks off and are not a separate idea, so the name still says what the type is for. It matches `TableRenameByHand`, where the noun is the action done by hand. The interface doc and the property doc now agree: the target supplies the hook when turning checks off is the route it gives users, and `undefined` means the route is to drop each such key and add it again. The interface no longer says "a target that cannot drop one foreign key", which would have kept a target that can do both, such as MySQL, from choosing this route.

**Shape.** Four fields, each of which a real target fills or leaves empty for a reason: MySQL has no row-check statement, and PostgreSQL needs no caveat because it does not use the hook. A required key typed `| undefined` follows the repository rule and makes every target author decide. The publish-time cost is settled now, before release, as round 40 asked.

## Are the user-facing messages true?

I checked each form of the route against the code and against each database's documented behaviour.

| Form | Target | True? |
| --- | --- | --- |
| Blocking key: drop the key, give new values, set the referring column, add the key again | PostgreSQL | Yes. Journey K2 asserts it whole and the family rows cover the plural and mixed forms. With renames, the names in the drop, set and add steps are those the run leaves, which is when the user takes the steps. |
| Blocking key: checks off, give new values, set the referring column, checks on, `PRAGMA foreign_key_check`, then the caveat | SQLite | Yes. With `foreign_keys` off, no key stops or cascades a change. `foreign_key_check` lists every row that violates a key. The pragma does nothing inside a transaction, and the library's default is off. Journey K1 asserts the text whole, shows that the update fails with `FOREIGN KEY constraint failed` while checks are on, runs the steps as written, and finds no row. |
| Every key cascades: "with foreign key checks on (`PRAGMA foreign_keys = ON`), give column … its new values yourself; … cascades …", then the caveat | SQLite | Yes. Cascades run only while checks are on, and the caveat says why the user has to turn them on. |
| Cascading key beside a blocking one: every referring column is set by hand, "With foreign key checks off, … cascades nothing, so its column is set too" | SQLite | Yes. |
| No key left in the destination: "change the values in column "id" yourself." | Both | Yes, as round 40 found: the run drops the key. |

The caveat now comes after the route instead of inside the "off" step. It no longer says "outside a transaction" as an instruction. It states the fact ("ignores `PRAGMA foreign_keys` inside a transaction"), and a user who runs the steps inside one gets a foreign key error, which changes nothing. That is a loud failure, not a silent one, so no user is misled into losing data.

## API records

- `@prisma/orm-family-sql/api.txt` lists `ForeignKeyChecksOffByHand` with `caveat: string | undefined`, `check: string | undefined`, `off: string` and `on: string`, and `StatementPlanningTarget`'s `foreignKeyChecksOffByHand: ForeignKeyChecksOffByHand | undefined`. That matches the source and the export in `exports/control.ts`. The old interface was added by this pull request and never released, so removing it needs no break record.
- `api-breaks.json`: the `planStatements` record's fingerprint is recomputed, and its reason names "the required property `foreignKeyChecksOffByHand`" beside `columnDependents`.
- `upgrade-instructions/pending/sql-reused-storage/extension/instructions.md`: the summary lists the new required property, and a new bullet gives each field, says the plan writes the sentences, and gives both targets' values. Its detection matches `StatementPlanningTarget`, which every implementer names.
- `wip/storage-takeover/api-section.md` describes `foreignKeyChecksOffByHand` and names `ForeignKeyChecksOffByHand`, with SQLite's route and PostgreSQL's `undefined`. `check-api-section.mjs`: 53 names, ok.

These four agree with each other and with the code, with one wording point (smaller point 1).

## Smaller points

1. **The upgrade note gives two conditions that can both hold.** It says to return a `ForeignKeyChecksOffByHand` "if the way your database lets a user change values a foreign key would stop is to turn foreign key checks off", and to set `undefined` "if the user can drop each such foreign key and add it again". On a database that allows both, such as MySQL, both sentences apply. The property doc avoids this: it says the target chooses which route it gives users. Reword the note the same way, for example: "Return a `ForeignKeyChecksOffByHand` when the route you give users is to turn foreign key checks off …; set it to `undefined` when the route is to drop each such foreign key and add it again." An extension author would not get stuck, because either choice yields a true route, but the note should say that the target chooses.
2. **The Migration System doc does not mention the by-hand route or the hook.** The reused-storage paragraph says a reused key column "is refused before any question" and that "each refusal names the rename that keeps the column's values". It describes the target's part in `columnDependents` ("The target reports what uses the column …") but not this new published extension point. Add one sentence: the refusal also gives a route for giving the column new values by hand, drop and add the referring keys on PostgreSQL, or turn foreign key checks off on SQLite, from statements the target supplies through `foreignKeyChecksOffByHand`, with every referring table and column named as the change leaves them.
3. **A blank line now separates the SQLite planner's doc comment from `export class SqliteMigrationPlanner`.** On `origin/main` the comment sits directly on the class. TypeScript still attaches the comment, so this only adds a stray difference from main. Remove the blank line.

## The departures from the brief

| Departure | Verdict |
| --- | --- |
| The brief offered two shapes (whole statements, or family-written joining words); the change does both: statements from the target, and every joining word from the family | **Agree.** This is the `TableRenameByHand` split, and it removes the grammar coupling entirely. |
| `on` became one statement and `check` a separate optional field, where before `on` was a list of steps | **Agree.** The family can now say what each statement does, and a target without a row check is typed and tested. |
| The caveat moved from inside the "off" step to whole sentences after the route | **Agree.** See "Are the user-facing messages true?" above. |

## Considered and not raised

- **The refusal's summary mixes tenses.** The summary is `Cannot drop column "<location.table>"."<location.column>": … column "author_id" of table "posts" refers to it`. It names the dropped column as the change leaves it and the referring column as the database has it. This differs only when the same change renames the reused column's table. The sentence stays readable, and this round did not change it. Not worth a change now.
- **A referring field renamed by a statement the user has not passed yet.** The route is computed from the renames planned so far. If the change also renames the referring field and its column, the planner asks about that field first, and the route reflects the statements given. If a key were left out of the route this way, the database would refuse the update with a foreign key error and change nothing.
- **The route names the reused column without its table** ("give column "id" its new values"). This is unchanged from earlier rounds, and the sentence before it names the table.
- **"SQLite starts each connection with foreign key checks off."** This is true of the SQLite library and the `sqlite3` shell. Some drivers turn checks on, but the route tells the user to set them explicitly either way.
- **The CLI files in the framework domain.** The diff only renames two helpers in `packages/1-framework/3-tooling/cli`, which this pull request already owns. No framework interface changed.
