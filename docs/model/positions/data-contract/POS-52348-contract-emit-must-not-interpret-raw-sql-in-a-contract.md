---
type: Position
description: "`contract emit` must not interpret raw SQL in a contract source, and only bring its white space into one form, such as by removing the indentation that all lines share."
---

# Scope

Raw SQL in a Prisma schema and in TypeScript. This can change a string constant that spans several lines. Two places check the form of the text: a default is refused for example with a semicolon or a comment, because it has to be a single expression, and the text in `Raw` has to be a single type name. The exception in TypeScript is `.default({ kind: 'function', expression })`, which stores its text as it is written, without these checks. `db verify` and migrations parse a default only to compare it with the one that the database reports

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Prisma Schema Language](../../../design/subjects/data-contract/prisma-schema-language.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
