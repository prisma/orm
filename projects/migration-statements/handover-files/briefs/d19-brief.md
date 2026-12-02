# Round 39: final findings (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites; full cached `pnpm build` under the lock, never single packages; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; both sign-offs, no AI attribution; do not push). Do not edit `wip/storage-takeover/pr-head.md` or `pr-tail.md` (I edit the description); `api-section.md` and `messages.md` are yours.

Fix every finding in `projects/migration-statements/slices/storage-takeover/reviews/merge-r38-system-design-review.md`, `merge-r38-code-review.md`, and the reader notes below. Where the code shows a text below would be untrue, make the smallest change that keeps it true and report it.

## Texts

Kept-snapshot warning (S01: it follows runs that did change the structure):
> This run kept the contract snapshot in migrations/snapshots/<hash>/, an earlier version of your contract that describes the same database structure, which db update compares your contract with. The comparison raises questions this run did not answer. The next db update against a database whose structure matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.

(Could-not-tell variant: "This run could not tell whether the comparison raises questions: <reason>. If it does, …".) Change `CONTRACT_SNAPSHOT_IS` and every message that uses it so that no message calls the snapshot of the contract this run applied "the previous version": the not-written warning says "the contract snapshot of this run's contract".

## Reader notes (round 38)

1. "so each row takes its default, if the field has one every row can hold" → "if the field has one that every row can hold".
2. 4.1 summary "Cannot update the database: its contract snapshot cannot be read": "its" points at the database. Say "the contract snapshot in migrations/snapshots/<hash>/ cannot be read".
3. 4.2 offers deleting the snapshot folder and names only the ref cost, but 4.1/3.3 say that without a readable snapshot db update cannot tell when a new object takes a removed one's place. Name that cost too, in the deletion advice.
4. 3.3 is a warning after a successful run, yet its advice ends "Restore it from version control, then run the command again." Name the command (db update) and why ("so it compares against the restored snapshot").
5. 2.3 "means dropping row-level security policy "audit_read" first" names no table: "policy "audit_read" on table "<table>"".

## From the code review, choices

- Backfill advice (S05/F02): build it from the run's actual consents (flags, prompt answers and those a data protection policy gave), with a test where the answer came from the prompt.
- Key-column route (S04/F04): read the referencing foreign key's `onUpdate`, and give a route that works when run as written in each case (with no action set, the steps must run in one transaction or in an order the key allows). Test the default case on Postgres.
- `--allow` (F03): one helper drops statements `migration plan` does not accept; use it at all four advice sites.
- `PostgresColumnDependent.table` → `ownerTable` (S02); drop its repeat of `policyOn` if redundant. Regenerate API lists, recompute fingerprints, update `api-section.md` (also name `addedOptional`), and run `check-api-section.mjs` (it must print `ok`).
- Variant (S03): one source for the new object in a removed one's place; `DeletedSubject.added` is filled for the variant case.
- Untested plural forms of the not-written warning (S06/F05): test whole.
- Leftovers: `sameStorageRefusal` doc comment; `answerText` uses `migrationSubjectKey`; one way to write commands in the family.

## Done when

As round 38, with `messages.md` updated. Append "Round 39" to `d01-notes.md`. Report departures and exact test counts.
