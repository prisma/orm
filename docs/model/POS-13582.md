---
type: Position
description: "A command must either work on the files of the repository or change a database, and not both."
---

# Scope

Every command. A command that changes or signs a database may write a record of it into the repository: a ref and the snapshot of its contract, and `db sign` one of these for each contract space that it signs. `contract infer` reads a database and writes a file, but changes no database
