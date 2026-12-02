# Round 34: fix the reader's and reviewers' findings on the messages (prisma/orm#31295)

Same branch and rules as `d13-brief.md` (tests first where behaviour changes; one test file at a time under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; `pnpm test <file>` from the package; no whole suites or whole-repo builds; no change to `packages/1-framework` outside `3-tooling/cli`; never /tmp; commit with both sign-offs, no AI attribution; do not push).

Read in full first:

- `wip/storage-takeover/messages.md` (your list from round 33);
- `wip/storage-takeover/r33-reader.md`, a fresh reader's notes on the "after" texts;
- `projects/migration-statements/slices/storage-takeover/reviews/merge-r33-system-design-review.md` and `merge-r33-code-review.md`.

Fix every finding in all three. The term choices below are our best judgment; where one reads worse in a real message, say so and do better.

## Terms, used the same way in every message

- **Who made the change.** The user changed their schema file, so write "Your change removes model "Account" and adds model "Person"", not "The contract removes". Say "contract" only where the user must know it, such as the snapshot.
- **What does not change.** Never "the database schema does not change": the reader just changed their schema. Say what is literally true: the change needs nothing in the database itself to change, e.g. "Your change leaves the database's structure as it is".
- **Which databases.** Replace "databases with this schema" with words a user can check, e.g. "every database whose structure matches this contract". One phrase, everywhere.
- **Enum values.** "enum value "Status.CANCELLED"" is the member (the project's term); "the stored value "cancelled"" is the string in the rows. Never "member", never a bare "value" that could mean either.
- **Where it is stored.** Name the table or column the user can see in their database. If the CLI's vocabulary rule forbids the words "table" and "column" in CLI code, find the stored name the CLI can print without them (for example "stored as "accounts"", or a text the family or target supplies), rather than "in its place in the database".
- **No internal nouns:** not "storage", "planner", "plan" (to a `db update` user), "resolve", "subject". "Change policy" stays only where it is the user's own setting, with a word on what it is.

## Shape of the reused-storage question

For a model, something like:

> Your change removes model "Account" and adds model "Person", stored under the same name, "accounts". The rows of "Account" are still there, so they would become rows of "Person". Renaming keeps them as rows of "Person"; deleting deletes every row of "accounts".

Name the place before the consequence, say "delete" once, and mention only the answers really offered.

## Repetition

The sentence about the first answer counting for every database appears in several messages. Check which can print in the same run; where two can, keep it in one.

## Two choices from the code review

- **`DeleteEveryRowCall` on SQLite:** export it from the same entry points as the other SQLite call classes, as Postgres exports its own. Main's break records tell users to narrow a plan's calls with `instanceof` the exported class, and a plan may now hold this one. Then reword the SQLite break records that still say it joins `SqliteOpFactoryCall`, which is no longer published, and name the new export in `wip/storage-takeover/api-section.md` (run `node wip/storage-takeover/check-api-section.mjs 20b3d93b12 wip/storage-takeover/pr-body.md` after `cat pr-head.md api-section.md pr-tail.md > pr-body.md`; it must print `ok`). Regenerate API lists with `pnpm api:update` after building what changed (a filtered build of the SQLite target's dependents, under the lock), recompute changed break-record fingerprints with `node wip/storage-takeover/resolve-breaks.mjs <file>` (it recomputes every record's fingerprint from the package's api.txt), and run `pnpm api:compat`, `pnpm api:check`, `pnpm api:sets` and `pnpm api:break-reasons`.
- **The kind guard:** replace `isKnownKind` with a check that keeps the compile-time exhaustiveness: in each throwing branch, assign the kind to a `FutureCase`, the way main does elsewhere, and do not keep a second hand-listed set of kinds.

## Done when

The same checks and journeys as round 33 pass, `messages.md` is updated to the new "after" texts, docs that quote a changed message match, and `wip/storage-takeover/pr-head.md`'s "At a glance" question matches. Append "Round 34" to `d01-notes.md`. Report what you changed per finding, what you did not change and why, and exact test counts.
