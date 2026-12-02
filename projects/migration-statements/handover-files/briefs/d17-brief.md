# Round 37: the reader's round 36 findings (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites; for builds use the full `pnpm build` under the lock, which Turbo caches, never single packages; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Planting wrong text to see a test fail is fine; revert it before committing.

Read `wip/storage-takeover/r36-reader.md` and, when they exist, `projects/migration-statements/slices/storage-takeover/reviews/merge-r36-system-design-review.md` and `merge-r36-code-review.md`; fix every finding in them. The texts below replace round 36's for the messages they cover. Change one only where the code shows it would be untrue, and report each change.

## Terms

- The databases: "the databases whose structure already matches your contract" in full once per message, then "those databases". Never "the databases that match it", never "your contract changes nothing".
- What does not change: "your change needs nothing in the database's structure to change".
- The snapshot: "the previous version of your contract", kept under `migrations/snapshots/<hash>/`.
- Use "if", not "while", for a condition.

## Question (section 1)

- Several operations: "Deleting runs these operations:" and the list.
- Temporary value: name the value, e.g. "Deleting deletes them and gives "User.alias" an empty string in every row, which you then replace with real values."
- Required otherwise: "… takes its default; if it has none, the migration stops before changing anything if "User" has rows."
- Enum, required field: "Deleting works only once no row holds "cancelled": "Task.status" is required, so until then the migration stops before changing anything." Optional field: "Deleting clears "cancelled" from "Task.status" in those rows." List: as now.

## migration plan routes (section 1.2): two numbered steps

Model:
> migration plan cannot offer to delete the rows of "Account": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To delete the rows instead:
> 1. Delete them by hand in each of those databases.
> 2. Answer with `--rename Account:Person`. With the rows gone, the rename has the same result as a delete, and the answer counts for all of those databases.
> Or, in place of step 2, run `prisma db update --delete Account` against one of those databases.

Field:
> migration plan cannot offer to delete the values of "User.nick": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To give "User.alias" values of its own instead:
> 1. Set them by hand in each of those databases. Until you do, "User.alias" holds the values of "User.nick".
> 2. Answer with `--rename User.nick:User.alias`. The answer counts for all of those databases.

Enum value:
> migration plan cannot offer to delete the stored value "cancelled": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To stop using "cancelled" instead:
> 1. In each of those databases, change "Task.status" by hand in every row that holds "cancelled": to another of the stored values of "Status", or to no value if "Task.status" is optional. "Status.VOIDED" will not do, because it also stores "cancelled".
> 2. Answer with `--rename Status.CANCELLED:Status.VOIDED`. With no row holding "cancelled", the rename has the same result as a delete, and the answer counts for all of those databases.
> Or, in place of step 2, run `prisma db update --delete Status.CANCELLED` against one of those databases.

(Drop "if db update is allowed to change it": db update refuses by itself where it is not allowed.)

## migration plan refusal (2.1), Why

> Delete those rows by hand instead, in each database whose structure already matches your contract. Then run `prisma db update --delete task` against one of those databases: db update records the deletion for all of them and will not ask about these rows again.

## Family refusals

- 2.2's Why does not repeat its summary; make it match 2.5.
- 2.3 hidden-policy summary: name the subject of "would stop the drop" (e.g. "… so its policy would stop the drop").
- 2.3 ending "in each database you apply this change to": say which change ("this rename", or "your contract's change"), whichever is true.

## Kept-snapshot warnings (3.1, 3.2)

> Kept the contract snapshot migrations/snapshots/<hash>/, the previous version of your contract that db update compares against for the databases whose structure already matches your contract. The comparison raises questions this run did not answer. The next db update against one of those databases asks them, and its answers count for all of those databases, so run it against one that still holds the data the questions are about.

Could-not-tell variant: "This run could not tell whether the comparison raises questions: <reason>. If it does, …".

## --delete warning (3.4)

> Your change needs nothing in the database's structure to change, so this run's answer, <the change, e.g. "delete the rows of model "Account"">, counts for the databases whose structure already matches your contract, and db update will not ask it again on the others. Make the same change by hand in each of those databases that still holds <the data, e.g. "rows of "Account"">. A database you already changed needs nothing more.

Enum variant: "… change "Task.status" in every row that holds "cancelled" to another of the stored values of "Status", or to no value if "Task.status" is optional. "Status.VOIDED" will not do, because it also stores "cancelled"."

## Snapshot not written (3.5), with an answer

> The command below gives the same answer. Its --delete also deletes anything the app has written since this run where "Account" was stored, so run it before the app writes more.

## From the round 36 code review (also fix)

- The 11 `orm-toolchain` break reasons that still say `deletedEnumValues`.
- The Postgres `name` of constraints, triggers and rules is the identity ("users_n_trg on public.users"), not the name a user types; make it the bare name (with the table named separately where the message needs it), and make the family test use what the real target produces.
- A unique field with a default does not "take its default" when the table has two or more rows; say what is true.
- The key-column refusal names two columns, then says "the column": name which.
- The family must not write the binary name (ADR 239): use the same `{bin}` placeholder and `--config`/`--db` handling the CLI uses for its own commands.
- Tests for: the unreadable-snapshot summary; the list and several-fields forms of the by-hand enum text (fix its grammar slip); the no-statement refusal form; the real `deletedSubjects` producer for models and fields.
- One name for "the new object stored in a removed object's place" across `added`, `storedInItsPlaceBy`, `alsoStoredBy` and the rename's right side, worked out in one function; and keep message phrases (`DeletedSubject.described`) out of the exported control API result if the CLI can render them itself.
- The garbled sentence in the upgrade note; "starts empty" in the spec's rule; the "What the two answers do" section of `pr-head.md`, which must say what `--delete` really does for each kind of field.

## Done when

As round 36 (whole-text assertions, typecheck and lint for every touched package and the integration tests, `lint:deps`, `lint:ratchets`, `check:error-reference`, API checks if any list changes, the five journeys, `messages.md` latest text only, the "At a glance" in `pr-head.md`, docs that quote a changed message). Append "Round 37" to `d01-notes.md`. Report departures and exact test counts.
