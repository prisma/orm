---
type: Position
description: "A ref must declare the policies of its database, too, because a plan that is made offline has to know them without the database."
x-follows-from: [POS-51379]
---

# Scope

Every target. The policies in the database are in force, and the ref declares which ones it should have (POS-60968). The database itself has them as well (POS-51379)

# Presented in

* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
