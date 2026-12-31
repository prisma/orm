---
type: Position
description: "`db sign` must be refused in a database that allows only migrations, because it can take a database off its migration graph."
x-follows-from: [POS-62109, POS-69583]
---

# Scope

Every target. It signs with whatever contract the schema satisfies. If no migration starts or ends at this contract, `db migrate` refuses the database afterwards (POS-62109). The change policy therefore treats it like a change without a migration

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
