---
type: Position
description: "Before a team switches a database from `db update` to migrations, it has to make sure that the ref `db` names the contract in the signature, because the first plan starts there."
x-follows-from: [POS-50413, POS-58525, POS-74593]
---

# Scope

Every target. A `db update` with `--db` or in CI has moved no ref. The team then runs `db sign --db <url>`, as long as its models still describe this database, and changes the models afterwards

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
