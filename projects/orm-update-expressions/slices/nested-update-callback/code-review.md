# Code review — slice `nested-update-callback`

Maintained by the reviewer. The orchestrator writes only "Subagent IDs" and "Orchestrator notes".

## Subagent IDs

- Implementer: (set on dispatch 1)
- Reviewer: (set on the first review)

## Scoreboard

| Done condition (slice spec) | State |
|---|---|
| Nested `updateAll` and `update` with a callback run on Postgres, SQLite, MySQL and MariaDB with one `UPDATE` | open |
| Negative type test for each listed rejection | open |
| Type test: the callback after `variant(v)` receives the variant's fields with and without `where` | open |
| Unit tests for the three relation shapes and the parent-link refusal | open |
| No existing type test changes | open |
| `pnpm test:integration` and the MySQL live tests pass on the final commit | open |
| "API changes" text | open |
| At most 1,000 changed hand-written lines against `7203ec41c55a4` | open |

## Findings log

None yet.

## Round notes

None yet.

## Orchestrator notes

- 2026-12-02. The operator settled the slice spec's three open questions before the build: the object form's type changes on a relation the record holds the key for; slice 7 owns a nested callback's read of a field in a variant's own table; the MySQL and MariaDB containers may be started from this worktree.
- The Drive trace emitter is outside this worktree, which the operator's instructions put off limits, so no trace event is emitted in this session.
