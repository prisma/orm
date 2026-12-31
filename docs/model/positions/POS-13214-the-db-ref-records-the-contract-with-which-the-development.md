---
type: Position
description: "The `db` ref records the contract with which the development database was last signed, and `migration plan` and `migration new` must start from it unless `--from` names another start, or `migration plan` gets one from `--advance-ref`."
x-follows-from: [POS-74183]
---

# Scope

Every project that has a `db` ref. On an empty migration graph, `migration new` refuses to start there

# Presented in

* [Glossary](../../design/glossary.md)
* [The commands for migrations](../../design/subjects/migrations/commands.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
* [Refs](../../design/subjects/migrations/refs.md)
