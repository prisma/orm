---
type: Position
description: "Two contracts must count as the same for the plan of a query and for the start of a migration if their storage hashes are equal."
x-follows-from: [POS-62493]
---

# Scope

Every plan and every migration, on every target. So a new name for a relation or another list of capabilities makes no difference there. When the application first uses a SQL database, the runtime also compares the lists of capabilities.

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
