---
type: Position
description: "`db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it."
---

# Scope

Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
