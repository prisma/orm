# Deferred

## Extensions an application declares are created in no particular order

An application that declares two PostgreSQL extensions where one requires the other, such as `pg_search`, which needs `vector`, gets their `CREATE EXTENSION` operations in the planner's order for the `dep` bucket, which does not follow PostgreSQL's `requires` between extensions. If the dependent one comes first, the apply fails. The release candidates have the same problem (ParadeDB's journey test asserts that `vector` must exist first), so this project does not make it worse. PostgreSQL's own answer is `CREATE EXTENSION … CASCADE`, which installs what an extension requires; deciding whether the planner uses it, and where the required extensions then land, is a design question of its own. Found by the slice 3 system-design review.
