---
type: Position
description: "If the database no longer has a prepared statement, or its plan is out of date, the driver must prepare it again and repeat it once."
x-follows-from: [POS-15191, POS-80864]
---

# Scope

SQL databases, for drivers that have the database keep it. The driver doesn't repeat it if the first attempt may have stored something, or if its transaction or savepoint has begun to end. How a driver recognizes the case is different for each database

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
