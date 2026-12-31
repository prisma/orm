---
type: Position
description: "`db sign` must be refused in a database that allows only migrations, because it can take a database off its migration graph."
x-follows-from: [POS-62109, POS-69583, POS-86008]
---

# Scope

Every target. The only exception is `db sign --force` (POS-74780). The command signs with whatever contract the schema satisfies. If no migration starts or ends at this contract, `db migrate` refuses the database afterwards (POS-62109). The change policy therefore treats it like a change without a migration

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
