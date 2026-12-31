---
type: Position
description: "The author of a facade should check it in a new application that depends on nothing from Prisma but the command line."
x-follows-from: [POS-37223]
---

# Scope

Every facade by another author, because an import from a package that the application doesn't list shows only there. The packed facade is installed, then `prisma orm init`, `prisma contract emit` and `prisma migration plan` run, and the types are checked with `skipLibCheck` off. This reaches no database, so `db migrate`, `db verify` and the queries of a client have to be tried as well

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
