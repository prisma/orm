---
type: Position
description: "Code that sends no query must be able to use the contract without loading the driver."
x-serves: [PRI-349229]
---

# Scope

Applications on every database, through the entry point `/static` of the package for it, such as `@prisma/orm-postgres/static`. An example is code in the browser that shows the values of an enum

# Presented in

* [Supported platforms](../../design/subjects/supported-platforms.md)
