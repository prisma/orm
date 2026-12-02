# Round 38: last findings on the messages (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites; full cached `pnpm build` under the lock, never single packages; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Planting wrong text to see a test fail is fine; revert it before committing.

Read and fix every finding in: `wip/storage-takeover/r37-reader.md`; `projects/migration-statements/slices/storage-takeover/reviews/merge-r37-system-design-review.md` and `merge-r37-code-review.md`; and the faults in `projects/migration-statements/manual-qa-reports/2026-12-01-qa-reused-storage-sql-messages.md` (if it exists when you start; otherwise I will send them). The texts below replace round 37's for the messages they cover. Change one only where the code shows it would be untrue, and report each change.

## Terms

- **The snapshot**, one definition everywhere: "the contract snapshot in migrations/snapshots/<hash>/, the previous version of your contract that db update compares your contract with". Never "the copy of the contract the database was last updated to".
- **The databases:** give the reason before the phrase: "Your change needs nothing in the database's structure to change, so …" then "the databases whose structure already matches your contract", then "those databases".
- **The deleted thing** is named the same way in every message about one answer: "delete the rows of model "Account"", "delete the values of field "User.nick"", "delete enum value "Status.CANCELLED"".
- **Commands from the SQL family:** in backticks, without the binary's name and without `{bin}`: "run `db update --delete User.nick` against a database". The CLI's own routes keep `prisma …` with `--config`/`--db`.
- **Names:** an object that belongs to a table is named bare with its table separately: "constraint "posts_author_n_fkey" on table "ext.posts"". A view is named as the user types it: "view "ext.user_names"".

## Texts

Note on the first question (`db update` only; check that `migration plan` never prints it, and if it does, leave it out there):
> Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.

Field question, required cases (one sentence each):
- No default: "Deleting deletes them. "User.alias" is required, so db update fills it with an empty string in every row, which you then replace with real values." (Name the value the type really gets: an empty string, 0, …)
- Otherwise: "Deleting deletes them. "User.alias" is required, so each row takes its default, if the field has one every row can hold. If not, and "User" has rows, the migration stops before changing anything."

Enum route, step 1:
> 1. In each of those databases, change "Task.status" by hand in every row that holds "cancelled". Set it to another of the stored values of "Status", or to no value if "Task.status" is optional. "Status.VOIDED" will not do, because it also stores "cancelled".

`--delete` warning when the structure does not change:
> Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share this run's answer: db update will not ask this question on any of them again. In each of those databases that still holds rows of "Account", delete those rows by hand. The database this run changed needs nothing more.

Field: optional field: "… that still holds values of "User.nick", clear them or set them to what "User.alias" should hold."; required field: "… set them to what "User.alias" should hold." Enum: as the route's step 1. Several answers: "… that still holds data this run deleted, …".

Snapshot kept (3.1; 3.2 adapts the second sentence as now):
> This run kept the contract snapshot in migrations/snapshots/<hash>/, the previous version of your contract that db update compares your contract with. Your change needs nothing in the database's structure to change, and the comparison raises questions this run did not answer. The next db update against a database whose structure already matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.

Snapshot not written, with an answer (3.5), last sentence by kind:
- Model: "Its --delete also deletes rows of "Person" the app has written since this run, so run it before the app writes more."
- Field: "… also deletes values of "User.alias" the app has written since this run, …"
- Enum: "Its --delete acts again on every row that holds "cancelled", including rows the app has written since this run, so run it before the app writes more."
Test each form whole.

`migration plan` refusal with no `--delete` (2.1): no capitalised label inside the sentence, and no claim the change needs nothing in the structure where the change is to the structure. Use a case that can really happen at an unchanged structure for its test, or remove the form if none can. Keep `--delete task` only if a model name is truly not available for that data, and say in your report why.

2.3/2.4: "pass that rename, then, in each database you run it against, …"; one verb, "refers to", in summary and why; rewrite "the values in table "posts" that refer to them yourself" as two plain steps.

## From manual QA (report: `projects/migration-statements/manual-qa-reports/2026-12-01-qa-reused-storage-sql-messages.md`)

Fix faults 2 (covered by the required-field texts above), 3 (the advice after a required enum field stops leaves out `--delete User.nick`; this branch makes it reachable, so make the advice carry the statements the run was given), 4 (two colons in the list-field by-hand text), 5 (the variant question: say that the new model now uses the table, and why `--rename` is not offered, in the same shape as the model question), and 6 (the operation count and "Database already matches contract" above a delete, if the cause is in this branch's code; otherwise record it). Record faults 1 and 7, which come from the engine or main, in `projects/migration-statements/deferred.md` in one line each.

## Done when

As round 37. Add the end-to-end test that a deleted model fills `deletedSubjects`. Fix the API section's "names its schema and table" for views. Append "Round 38" to `d01-notes.md`. Report departures and exact test counts.
