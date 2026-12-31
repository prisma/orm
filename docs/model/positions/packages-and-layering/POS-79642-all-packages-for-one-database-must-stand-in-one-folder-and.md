---
type: Position
description: "All packages for one database must stand in one folder, and import only those of this folder that have a lower number."
x-follows-from: [POS-76249]
---

# Scope

Every database in `packages/3-targets`, for the packages of its own database. A driver imports none of the others, although its number is higher. MariaDB's packages stand in the folder of MySQL and import MySQL's. Extensions for a single database stand elsewhere

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
