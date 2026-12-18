# Deferred

## Extensions an application declares are created in no particular order

An application that declares two PostgreSQL extensions where one requires the other, such as `pg_search`, which needs `vector`, gets their `CREATE EXTENSION` operations in the planner's order for the `dep` bucket, which does not follow PostgreSQL's `requires` between extensions. If the dependent one comes first, the apply fails. The release candidates have the same problem (ParadeDB's journey test asserts that `vector` must exist first), so this project does not make it worse. PostgreSQL's own answer is `CREATE EXTENSION … CASCADE`, which installs what an extension requires; deciding whether the planner uses it, and where the required extensions then land, is a design question of its own. Found by the slice 3 system-design review.

## `db sign` reports advancing a ref it did not move

`db sign` always advances the `db` ref and prints `Advanced ref "db" → X (was X)` when the hash is unchanged (`advancedRefSpans` in `packages/1-framework/3-tooling/cli/src/orm/db/sign.ts`). It should say nothing, or that the ref is unchanged. On main before this project; found in manual QA.

## A role the contract does not declare gives a control-policy warning on every `db update`

Every database role the contract does not declare resolves to namespace unbound with control `external`, and `db update` prints `MIGRATION.PLANNER_WARNING control policy suppressed: namespace "unbound" …` for each one, every run, with nothing the user can do (`resolvePostgresNodeIssueControlPolicySubject` in the Postgres target's `control-policy.ts`). Roles nobody declared should not warn. On main before this project; found in manual QA.
