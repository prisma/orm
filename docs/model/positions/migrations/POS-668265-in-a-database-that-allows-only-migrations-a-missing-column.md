---
type: Position
description: "In a database that allows only migrations, a missing column has to be brought back by a migration that the author writes by hand, because `migration plan` finds nothing to plan."
x-follows-from: [POS-52868, POS-58173, POS-74183, POS-231339, POS-564701]
---

# Scope

Every target, and everything else that has drifted. The migration leads to the next contract, or starts and ends at the present one. In the second case it has to contain a change of data, too, and it runs only if the ref requires its data invariant

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
