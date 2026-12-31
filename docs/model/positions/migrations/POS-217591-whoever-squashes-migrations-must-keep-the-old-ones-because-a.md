---
type: Position
description: "Whoever squashes migrations must keep the old ones, because a database in the middle of the range can go on only with these."
x-follows-from: [POS-58173, POS-72669]
---

# Scope

Every project. Only a database that is at the start of the squashed migration, such as a new one, can run that one

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
