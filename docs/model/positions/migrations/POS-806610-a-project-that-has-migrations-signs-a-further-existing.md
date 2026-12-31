---
type: Position
description: "A project that has migrations signs a further existing database with `db sign <contract>`, and names the contract that this database satisfies."
x-follows-from: [POS-62109, POS-69583]
---

# Scope

Every target. `db migrate` can go on from there only if a migration starts or ends at this contract (POS-62109). The command gets `--no-advance-ref` as well, so that the ref `db` stays at the contract of the development database (POS-94614)

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
