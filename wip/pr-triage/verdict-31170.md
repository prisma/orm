# #31170 fix(postgres): keep tables when schemas share role names

Author: azizu06. Base: `main`. Opened 2026-11-22. No reply from the team yet.

## What it changes

`coalesceSubtreeIssues` in the Postgres planner now folds an issue into an ancestor only when the ancestor's node has children. A missing or extra role (a leaf) at `database/myapp` therefore no longer swallows the `CREATE TABLE` issues under the schema `database/myapp`. Adds an end-to-end `db init` test.

## Evidence

- **Issue real, open, matching.** #31114 by elrancid, open, with a clear repro: a role named like a namespace makes `db init` create the schema but no tables, then fail `MIGRATION.SCHEMA_VERIFY_FAILED`.
- **Bug in current source.** Yes. The cause the issue found: role and extension nodes are children of the database root beside namespaces (`schema-ir/postgres-database-schema-node.ts:56-57`) and a role's `id` is its bare name (`schema-ir/postgres-role-schema-node.ts:41-42`). The differ pairs siblings by kind and id, but issue paths carry only the id, so `["database","myapp"]` names both the role and the schema.
- **Right layer: no, it treats the symptom.** The PR keeps the colliding paths and changes the coalescing rule so it happens not to fire for leaf nodes. Other code reads the same paths and still cannot tell a role from a schema: `diff-database-schema.ts:163` and `:276` scope issues by `issue.path[1]` against the contract's schemas; `control-policy.ts:313,334` read `issue.path[1]` as a role or schema name; `issue-planner.ts:463-487` match dependencies with `samePath`. The fix that removes the cause is a path segment that names the kind for root-level roles and extensions (as columns already use `column:id`), so a role and a schema of the same name never share a path.
- **Test that fails without it.** The new e2e test (role `myapp` and extension `pg_trgm` beside namespaces of those names). The author says it failed before. Not executed; needs CI. No unit test for `coalesceSubtreeIssues` itself.
- **Same mistake elsewhere.** The author checked SQLite, MySQL, MariaDB and MongoDB (flat trees). Agreed for those; the remaining sites are the Postgres ones above.
- **Safety.** Planner code and an e2e test.

## Verdict: Blocked on us

The bug is real and the test is useful, but the change works around colliding paths rather than removing the collision. Will should see it because it fixes the symptom.

## Recommendation for Will

Ask for the role and extension issue paths to carry their kind, keep the e2e test, and drop the change to the coalescing rule. An agent can write that request.

## Draft reply

Thank you for tracking this down and for the end-to-end test, which is exactly what we want to keep. The cause is that a role and a schema of the same name get the same issue path, `database/myapp`. Your change stops the coalescing step from mixing them up, but other code reads the same path and can still confuse them, for example the namespace scoping in `diff-database-schema.ts` (lines 163 and 276) and the policy checks in `control-policy.ts`. Could the path for a root-level role or extension name its kind, the way columns use `column:id`, so the two never collide? Then the coalescing rule can stay as it was.
