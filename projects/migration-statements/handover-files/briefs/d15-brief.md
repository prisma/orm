# Round 35: put the target texts into the code (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites or whole-repo builds; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push).

## Why this round is different

Two rounds of rewriting messages sentence by sentence left problems a fresh reader still stumbles on (`wip/storage-takeover/r34-reader.md`). So the texts below are written whole, as each message should read. Put them into the code as written, with the real names filled in. Change a text only where the code shows it says something untrue (for example which answers are offered, or what restricts a command); then make the smallest change that keeps it true and say so in your report. Also fix every finding in `projects/migration-statements/slices/storage-takeover/reviews/merge-r34-system-design-review.md` and `merge-r34-code-review.md`.

## Terms, the same in every message

- **Your contract.** In Prisma 8 the user edits their contract (`contract.prisma`), so "your contract" is their word. The change is "your contract removes … and adds …".
- **Which databases.** "every database whose structure matches your contract" in full, once per message; "those databases" after it in the same message.
- **The snapshot.** "the contract snapshot", introduced where it first appears in a message as the copy of the contract the database was last updated to, under `migrations/snapshots/`. Never "the contract the database is at".
- **Places.** Remove `PlannedDataLoss.storedAs` (round 34): `storageNameOf(operation)` names the operation's object, not where the field or model is stored, so on SQLite a rebuilt table's name stood in for a column. Say "stored in the same place as "Account"". Naming the table or column itself would need a new field on the framework's `MigrationDataLoss`, a framework-domain change, so it is not done here. Do not name a place two ways in one message.
- **Enum values.** "enum value "Status.CANCELLED"" for the member; "the stored value "cancelled"" for the string. Never a bare "value".
- **No** "plan" (except the command `migration plan`), "planner", "resolve", "storage", "subject", "contract space" (say "extension "ext""), or "Nothing would/does" as a subject.
- One idea per sentence where a sentence would otherwise chain "so … which … and".

## Target texts

Names follow the pull request's example. `<…>` is filled in by the code.

### The question (db update, migration plan)

Model:
> Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person". Deleting deletes them, so "Person" starts empty.

Field:
> Your contract removes field "User.nick" and adds field "User.alias", stored in the same place as "User.nick", so the values of "User.nick" are still there. Renaming keeps them as values of "User.alias". Deleting deletes them, so "User.alias" starts empty.

Enum value:
> Your contract removes enum value "Status.CANCELLED" and adds enum value "Status.VOIDED" with the same stored value, "cancelled". Renaming keeps the rows that hold "cancelled" as "Status.VOIDED". Deleting clears the stored value from those rows.

(Check what `--delete` really does to the column of a removed field, and to a required enum field, and keep the last sentence true.)

With several operations, the last sentence becomes "Deleting runs these operations:" and the list. Under `migration plan` when the structure does not change, the "Deleting" sentence is left out and the route below follows.

### Note on the first question db update asks when the structure does not change

> The first answer counts for every database whose structure matches your contract: db update records it once and does not ask it on the others. So answer on a database that still holds the data this question is about.

### migration plan when the structure does not change: why there is no delete, and the route

Model:
> migration plan cannot offer to delete these rows. Your contract needs no change to the database's structure, so db migrate would not run a migration on a database that already matches it. To delete the rows, delete them by hand in every database whose structure matches your contract. With the rows gone, a rename and a delete have the same result, so answer with --rename Account:Person, which needs no database, or run `prisma db update --delete Account` against one of those databases where db update may make changes. Either way, the answer counts for all of those databases.

Field:
> migration plan cannot offer to delete these values, for the same reason. To give "User.alias" its own values, first change the values "User.nick" stored to what "User.alias" should hold. Do this by hand in every database whose structure matches your contract. Then answer with --rename User.nick:User.alias, which needs no database, or run `prisma db update --rename User.nick:User.alias` against one of those databases where db update may make changes; it changes nothing there. Either way, the answer counts for all of those databases.

(The field route says "for the same reason" only if the model route's reason is in the same output; otherwise give the reason sentence from the model route.)

Enum value:
> migration plan cannot offer to delete this stored value. Your contract needs no change to the database's structure, so db migrate would not run a migration on a database that already matches it. To delete it, change every row that holds "cancelled" by hand, in every database whose structure matches your contract, to the stored value of another enum value of "Status", or to no value if the field is optional. "Status.VOIDED" will not do: it is stored as "cancelled" too. With no row holding "cancelled", answer with --rename Status.CANCELLED:Status.VOIDED, which needs no database, or run `prisma db update --delete Status.CANCELLED` against one of those databases where db update may make changes. Either way, the answer counts for all of those databases.

### Rows in other tables that reference deleted rows

Postgres (keep round 34's text, which reads well).

SQLite:
> Rows of "orders" may reference rows of "accounts". SQLite migrations run with foreign keys off, so the migration would delete the rows of "accounts", leave the rows of "orders" that reference them, and then fail its foreign key check. Before it runs, delete those rows of "orders" or point them at other rows. If you delete the rows of "accounts" by hand with foreign keys on, SQLite applies each foreign key's ON DELETE to the rows of "orders".

### migration plan refusal: a change no question covers, when the structure does not change

Summary:
> Cannot write a migration to delete the rows of "task" that hold the stored value "epic": your contract needs no change to the database's structure

Why:
> db migrate would not run a migration on a database that already matches your contract, so none of those databases would run this one. Make the change by hand instead, in every database whose structure matches your contract: <the operations, as a list>. Then run `prisma db update --delete <name>` against one of those databases. It makes the same change there and records it for all of them, so db update does not ask about it again.

(If `<name>` is a table name rather than a model, check whether a model name is available and use it.)

### Dropping the reused column, refused because only additive and widening changes are allowed

> Your contract removes field "User.nick" and adds field "User.alias", stored in the same place as "User.nick". Deleting the values of "User.nick" means dropping the column and adding it again, which is a "destructive" change, and <what restricts it, e.g. "this command makes only "additive" and "widening" changes">: <rest as now>.

Say plainly what restricts it: the command, or the database's change policy, whichever the code applies.

### Dropping the reused column breaks objects that use it

These refusals come from the SQL family, which may say "table" and "column" and name them ("users", "n").
- Lost trigger: "Dropping column "n" also drops trigger "users_audit", and your contract does not create it again."
- Blocking view: "View "v" uses column "n", so dropping the column would fail. Drop or change "v" first." (Keep the summary consistent: "… "v" uses it and would stop the drop".)
- Extension: "migration plan cannot see the objects extension "ext" adds to the database, so it cannot tell whether dropping column "n" breaks them. Run `prisma db update --delete User.nick` against a database instead, where they can be seen."

### Reused column is a primary key or is referenced

> Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. "id" is the primary key of table "users", and table "posts" references its values, so they cannot be dropped. To keep the values for "User.userId", pass --rename User.id:User.userId. To give "User.userId" its own values, pass that rename, then change the values yourself in every database whose structure matches your contract: <rest as now>.

### Deleting the removed model's rows, refused because only additive and widening changes are allowed

Summary: "Cannot delete the rows of model "Account": <what restricts it> allows only "additive" and "widening" changes".

Why:
> Your contract removes model "Account" and adds model "Person", stored in the same table, "accounts", so the rows of "Account" are still there. Deleting those rows is a "destructive" change. To keep them as rows of "Person", pass --rename Account:Person, <rest as now>.

### Contract snapshot kept because questions are unanswered

> Kept the contract snapshot migrations/snapshots/<hash>/, the copy of the contract that every database whose structure matches your contract was last updated to. db update compares your contract with it, and that raises questions this run did not answer. The next db update against one of those databases asks them, and its answers count for all of those databases. Run it against one that still holds the data the questions are about.

### Contract snapshot kept because the run could not tell

> Kept the contract snapshot migrations/snapshots/<hash>/, the copy of the contract that every database whose structure matches your contract was last updated to. This run could not tell whether comparing your contract with it raises questions: <reason>. If it does, the next db update against one of those databases asks them, and its answers count for all of those databases.

### db update --delete when the structure does not change

> Your contract needs no change to the database's structure, so this answer counts for every database whose structure matches your contract, and db update will not ask about it on the others. Any of those databases that still holds the rows of model "Account" needs the same change by hand: delete those rows. A database you already changed needs nothing more.

Enum edit: "give each row that holds "cancelled" the stored value of another enum value of "Status", or no value if the field is optional. "Status.VOIDED" will not do: it is stored as "cancelled" too."

### MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN

Summary: keep round 34's (names the path).

Why, no answer:
> Could not write it: <reason>. The next db update needs this snapshot, the copy of the contract the database was last updated to, for example to know what a --rename renames.

Why, with an answer:
> Could not write it: <reason>. This run's answer (delete model "Account") is therefore not recorded, and the next db update against any database whose structure matches your contract asks again. The command below gives the same answer. Its --delete also deletes whatever the app has written there since, so run it before the app writes more data.

### MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE

Why:
> The contract snapshot <path>, the copy of the contract the database was last updated to, cannot be read: <reason>. Without it, db update cannot tell when your contract removes a model, field or enum value and adds a new one in the same place. It would not ask what to do with the data already there, and the app would read that data as belonging to the new one.

Cost of deleting the folder (say only what the Why does not):
> A ref, or migration plan --from, that names the contract in this snapshot would also find nothing.

## Other findings from the round 34 review

Fix them all: the detached `planStatements` doc comment in the family's `statement-planning.ts`; "storage" as the user's word in the error reference (`CONTRACT_SNAPSHOT_NOT_WRITTEN`), the app upgrade note (heading and body) and the skill's migrations reference; and the journey and unit tests that pinned the round 34 place names. Add a SQLite question test for a reused column with an index, which a rebuild drops.

## Done when

Same as round 34: the changed test files pass and assert the whole new text (each fails on wrong text), CLI/family/target typecheck and lint, `lint:deps`, `lint:ratchets`, `check:error-reference`, the five journeys, docs that quote a changed message, `messages.md` (latest text only, no before/after history), and the "At a glance" question in `pr-head.md` copied from real journey output. Append "Round 35" to `d01-notes.md`. Report every place you departed from a target text and why, and exact test counts.
