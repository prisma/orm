---
type: Position
description: "`--backfill`, and `--convert` for a field, may be accepted only by `migration plan`."
x-follows-from: [POS-809821]
---

# Scope

Every target that plans them. `db update` refuses both, because the user has to write the conversion or the value in a migration file. It accepts `--convert` for a variant

# Presented in

* [Glossary](../../../design/glossary.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
