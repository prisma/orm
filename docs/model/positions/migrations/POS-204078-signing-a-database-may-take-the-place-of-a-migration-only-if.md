---
type: Position
description: "Signing a database may take the place of a migration only if the migration changes no data, or if this database doesn't need its data changes."
x-follows-from: [POS-84180, POS-89728]
---

# Scope

Every target. `db migrate` then starts after this migration, and no longer runs it there. Only a data invariant that the ref requires would show at the next deploy that the change of data is missing

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
