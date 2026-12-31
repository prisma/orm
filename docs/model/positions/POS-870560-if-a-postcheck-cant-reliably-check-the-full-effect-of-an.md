---
type: Position
description: "If a postcheck can't reliably check the full effect of an operation, the author of the operation has to leave the postcheck out, check less, or write a change of data in place of the operation."
x-follows-from: [POS-61871]
---

# Scope

Only operations of this kind, on every target. Without a postcheck, the operation must do no harm when it runs again. Less can be checked if the operation creates something: for a check constraint, the name and the kind, but not the condition, so one of the same name with another condition is taken for the right one. A change of data is right if the postcheck would pass before the operation as well as after it, such as for a conversion that keeps the type of the column. The comparison at the end of the run finds most of what is missed, but not everything

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
