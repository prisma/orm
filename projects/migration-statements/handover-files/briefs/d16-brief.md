# Round 36: last findings on the messages, and two defects (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites or whole-repo builds; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Planting wrong text to see a test fail is fine inside this worktree; revert it before you commit.

Read in full: `projects/migration-statements/slices/storage-takeover/reviews/merge-r35-system-design-review.md`, `merge-r35-code-review.md`, and `wip/storage-takeover/r35-reader.md`. Fix every finding in all three. The texts below replace round 35's where they cover the same message; as in round 35, change a text only where the code shows it would be untrue, and report each change.

## Defects first

1. **Cloudflare example snapshot (F02).** `examples/prisma-8-cloudflare-worker/migrations/snapshots/<hash>/contract.json` writes `requiredCapabilities` in the object form main no longer reads. Regenerate it the way the example's own scripts write it (check whether its storage hash, and so its folder name, changes), and add nothing that hides the problem. Then grep every committed `migrations/snapshots/**/contract.json` this branch adds for the old form.
2. **Field question untrue for required fields (S02, F01).** Find what `--delete` really does to the new field's column in each case (optional; with a default; required with no default; required enum, unique or foreign-key on a table with rows) on Postgres and SQLite, and make the question's last sentence true for each, in one short sentence per case. Add tests for the cases. Fix the skill and the by-hand warning that repeat the claim.

## Terms (in addition to round 35's)

- "change", never "operation", for "additive", "widening" and "destructive".
- SQL family messages say "column" and "table" and name them; the CLI says "stored in the same place as".
- Where the structure does change (family refusals), do not say "every database whose structure matches your contract"; say "each database you apply this change to".
- Commands and flags in a route are all written the same way: in backticks, a full command with `prisma`.
- An enum message names the field that uses the enum (e.g. "Task.status") wherever the code can; otherwise "the fields that use "Status"".

## Target texts

Shared note, on the first question of a round:
> Your answer counts for every database whose structure matches your contract: db update records it once and will not ask this question on the others. So give it while connected to a database that still holds the data this question is about.

Enum value question, last sentences:
> Renaming makes the rows that hold "cancelled" read as "Status.VOIDED". Deleting clears "cancelled" from "Task.status" in those rows; where "Task.status" is required, the migration stops before changing anything while any row still holds "cancelled".

(For a list field, say that deleting removes "cancelled" from the list.)

`migration plan` routes, each standalone:

Model:
> migration plan cannot offer to delete the rows of "Account". Your contract changes nothing in the structure of the databases that match it, so db migrate would run no migration on them. Instead, delete the rows by hand in every database whose structure matches your contract. With the rows gone, a rename and a delete have the same result, so then either answer with `--rename Account:Person`, which migration plan records without connecting to a database, or run `prisma db update --delete Account` against one of those databases, if db update is allowed to change it. Either way, the answer counts for all of those databases.

Field:
> migration plan cannot offer to delete the values of "User.nick". Your contract changes nothing in the structure of the databases that match it, so db migrate would run no migration on them. To give "User.alias" values of its own, set them by hand in every database whose structure matches your contract; until then it holds the values of "User.nick". Then either answer with `--rename User.nick:User.alias`, which migration plan records without connecting to a database, or run `prisma db update --rename User.nick:User.alias` against one of those databases, if db update is allowed to change it. That command changes nothing in the database. Either way, the answer counts for all of those databases.

Enum value:
> migration plan cannot offer to delete the stored value "cancelled". Your contract changes nothing in the structure of the databases that match it, so db migrate would run no migration on them. Instead, in every database whose structure matches your contract, change each row whose "Task.status" holds "cancelled" by hand, to the stored value of another enum value of "Status", or to no value if "Task.status" is optional. "Status.VOIDED" will not do: it is stored as "cancelled" too. Once no row holds "cancelled", either answer with `--rename Status.CANCELLED:Status.VOIDED`, which migration plan records without connecting to a database, or run `prisma db update --delete Status.CANCELLED` against one of those databases, if db update is allowed to change it. Either way, the answer counts for all of those databases.

`migration plan` refusal for a change no question covers:
- Summary: "Cannot write a migration to delete the rows of "task" that hold the stored value "epic": your contract changes nothing in the structure of the databases that match it, so db migrate would not run that migration on them"
- Why: "Delete those rows by hand instead, in every database whose structure matches your contract. Then run `prisma db update --delete task` against one of those databases, so that db update records the answer for all of them and does not ask about it again."

Family refusals for a reused column (2.2–2.4) and table (2.5): open with "Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n"." / "… stored in the same table, "accounts"." Both summaries end the same way: "…: this command allows only "additive" and "widening" changes". Key column: ""id" is the primary key of table "users", and column "<col>" of table "posts" refers to it, so the column cannot be dropped." Replace "those of the column, and those of the columns of table "posts" that refer to them" with "the values in column "id" and the values in table "posts" that refer to them".

Kept-snapshot warnings (fix S01: it is not true that every matching database "was last updated to" it):
> Kept the contract snapshot migrations/snapshots/<hash>/. It is the copy of the contract that db update compares your contract with, for every database whose structure matches your contract. The comparison raises questions this run did not answer. The next db update against one of those databases asks them, and the answers count for all of those databases, so run it against a database that still holds the data the questions are about.

(The could-not-tell variant: "This run could not tell whether the comparison raises questions: <reason>. If it does, …".)

`--delete` warning, field variant: name the new field ("change them to what "User.alias" should hold").

`MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN` with an answer, last sentences:
> The command below gives the same answer. Its --delete also deletes any data the app has written in that place since this run, so run it before the app writes more.

## Also

The several-changes form of the by-hand warning (F03) with a test; "the role this plan connects as" (F04) asserted whole; the dead `storageNameOf` test doubles (F06); the four places that parse rendered text back into a name (S04), by passing the name; the leftovers in the skill, the upgrade note, the unreadable-snapshot texts and the spec's "At a glance" (S08).

## Done when

As round 35: changed test files pass and assert whole texts; typecheck and lint for the CLI, family, targets, adapters and integration tests; `lint:deps`, `lint:ratchets`, `check:error-reference`; the five journeys; `messages.md` (latest text only); the "At a glance" in `pr-head.md` from real output. Append "Round 36" to `d01-notes.md`. Report each departure from a target text and why, and exact test counts.
