---
type: Position
description: "After two branches that each contain a migration are merged, the team has to plan a migration to their common contract and point the ref of the environment to this contract."
x-follows-from: [POS-51225, POS-58173]
---

# Scope

Every project, if both migrations start at the same contract. The command is `migration plan --advance-ref <name>`. If both branches have changed the same ref, Git reports a conflict in its file, and neither side is right: the team takes the hash of the main branch, keeps the ids of both sides, and plans again. As long as the ref names an older contract, `db migrate --to <name>` finds nothing to run and doesn't refuse

# Presented in

* [Migrations](../../design/subjects/migrations.md)
* [Refs](../../design/subjects/migrations/refs.md)
