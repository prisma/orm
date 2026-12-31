---
type: Position
description: "After a run has failed, the team has to correct the cause and run the same command again, and need not repair the database by hand."
x-follows-from: [POS-48552, POS-49675, POS-72669, POS-313866, POS-535302]
---

# Scope

`db migrate`, on every target. The run starts at the contract in the signature and skips the operations whose postchecks pass. If the cause is in a migration, its author corrects it, as far as POS-313866 allows, and it is reviewed again. On MySQL, MariaDB and MongoDB, which keep what has been done, operations without a postcheck run a second time, and so do those whose postcheck a later operation of the same run has made untrue. The exception is a migration on MongoDB that moves documents into a time-series collection (POS-739222)

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
