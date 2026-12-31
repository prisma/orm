---
type: Position
description: "If the change policy permits only migrations, a new list of required capabilities must reach the contract signature with the next migration that leads to the present contract."
x-follows-from: [POS-34207, POS-86008]
---

# Scope

Every SQL database, because `db sign` is refused there. No migration is planned for the list alone. Until that migration has run, `db verify` fails, and stops each deploy that runs it

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
