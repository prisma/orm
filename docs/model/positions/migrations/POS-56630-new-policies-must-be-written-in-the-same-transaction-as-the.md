---
type: Position
description: "New policies must be written in the same transaction as the contract signature of the application."
x-follows-from: [POS-96283]
---

# Scope

PostgreSQL, SQLite, MySQL and MariaDB, in a run that writes this signature. A run that changes nothing but the policies writes only them. On PostgreSQL and SQLite this is the transaction of the whole run. On MySQL and MariaDB, the changes to the schema are committed by then

# Presented in

* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
