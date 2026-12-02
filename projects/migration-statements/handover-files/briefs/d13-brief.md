# Round 33: rewrite the user-facing text this pull request adds (prisma/orm#31295)

Branch `gandhi-65/storage-takeover-sql`. Commit there (`git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`, no AI attribution lines), stage files by path, do not push. Tests first where behaviour changes; one test file at a time; every build, typecheck, lint or test under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock` (the machine runs many sessions, and the lock keeps heavy commands from piling up); `mise exec --`; run tests with `pnpm test <file>` from the package, never whole suites or whole-repo builds; no change to `packages/1-framework` outside `3-tooling/cli`; never write to /tmp; work only inside this worktree.

## Why

Will read this question, which `db update` prints for the example in the pull request (model `Account` removed, model `Person` added with the same `@@map("accounts")`):

> Delete every row of "accounts" would lose the data of model "Account". New model "Person" is stored where model "Account" was, so without an answer its data would read as the new model's.

and asked that every piece of public-facing text this pull request adds read well to someone who has never seen our code. What is wrong with it:

- An operation's label ("Delete every row of \"accounts\"") is used as the subject of a sentence. It is an imperative, so the sentence does not parse.
- "its data would read as the new model's" makes the reader work out what "its" is and what "read as" means. Say the literal thing: the table still holds Account's rows, and the app would read them as Person rows.
- It describes our mechanism ("is stored where … was", "without an answer") and not what the user changed and what each answer does to their data.

The reader is a developer, or an agent, who just changed their schema and ran a command. They need, in this order: what they changed that matters, what happens to their data, and what each choice does. The flags themselves are printed below the question as `→ Run the command again with --rename Account:Person`, so the text should say what each answer does, not repeat the flag syntax.

For example, the model case could read:

> The contract removes model "Account" and adds model "Person" in the same table, "accounts", which still holds the rows of Account. Renaming keeps those rows as rows of Person; deleting deletes them.

That is a direction, not fixed wording: improve on it. Mention only the answers the question really offers (under `migration plan` at an unchanged storage hash, delete is not offered, and the text explains why). Where the reused-storage sentence makes the operation-label lead redundant, it may replace it, for a single operation.

## Scope

Every user-facing string this branch adds or changes compared with `origin/main` (`git diff 20b3d93b12...HEAD`), in `packages/1-framework/3-tooling/cli/src`, `packages/2-sql-family/9-family/src` and `packages/3-targets/*/1-target/src` (and adapters if they hold messages): question text, refusals, error summaries, `why` and `fix` text, warnings, notices such as "Kept the contract snapshot of this storage", the unchanged-storage `--delete` warning, the lost-answer warning (`MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`), the `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE` refusal, precheck failure messages (SQLite triggers, enum values still held), the refusals for primary keys, referenced columns, variants, column dependents, other contract spaces and table swaps, and operation labels users see in plans and `migration.ts` ("Recreate table users without column n", "Delete every row of …"). Text that was on `main` and that this branch did not change is out of scope.

## How to judge each string

Read each one as a user who has never seen our source, with the edit questions below. Fix what fails; leave what reads well.

- Does every "it", "this", "there", "its" point at something the reader can find in the same message?
- Does it say what the user has and what to change, in their terms: their models, fields, enum values, tables, columns, commands and flags? No internal nouns (planner, subject, storage hash where "the database's tables" will do, snapshot without saying what it is, lowering, call, statement as our type), no function names treated as things the user owns. Naming a command or flag inside an instruction is fine.
- Is each sentence a full sentence with a real subject that does the verb? No labels as subjects, no telegraphic fragments.
- Is a term used for one thing only, and the same thing each time, across all the messages? Check the project's terms in `docs/` (Migration System doc, error reference, glossary) before choosing one.
- Can a sentence go? Cut what repeats the line before or what the `→` lines already say.
- Is a long message tiring even though each sentence is clear? Prefer two connected sentences, or a short list, to a run of short clauses.

## Deliverables

1. The rewritten strings, with tests updated to the new text. Behaviour does not change; if a test asserts text, update it, and make sure the test still fails if the message is wrong (non-vacuous).
2. `wip/storage-takeover/messages.md`: every string you judged, one entry each: where it is (file and function), when a user sees it, the text before, the text after (or "unchanged" and why it reads well). Show each with realistic names from the pull request's example (Account, Person, accounts; User.nick to User.alias on column n; CANCELLED to VOIDED storing "cancelled"), as a user would see it. Group by when the user sees it.
3. Docs that quote a changed message updated to match: `docs/reference/error-reference.md`, the CLI README, `docs/architecture docs/subsystems/7. Migration System.md`, `skills/prisma-8/references/migrations.md`, the upgrade notes under `upgrade-instructions/pending/sql-reused-storage/`, and `wip/storage-takeover/pr-head.md` (its "At a glance" question).

Done when: the changed test files pass, CLI typecheck and lint pass, `pnpm lint:deps` and `pnpm check:error-reference` (if present) pass, and the three journeys pass: `test/integration/test/cli-journeys/reused-storage.e2e.test.ts`, `reused-storage.sqlite.e2e.test.ts`, `reused-storage-shared-snapshot.e2e.test.ts` (run from `test/integration` with `pnpm test <file>`). Append "Round 33: message rewrite" to `wip/storage-takeover/d01-notes.md`. Report the strings you changed (count), the ones you left and why, any wording choice you are unsure of, and exact test counts.
