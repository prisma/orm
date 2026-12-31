---
type: Position
description: "The folders of a database must be numbered alike: `1-target` with the target descriptor, codecs, data types, and the planner and runner for migrations, `2-adapter` with the code that writes statements, `3-driver` with the connections, `4-codec-testkit` with help for testing codecs, and `9-facade` with the package that applications import."
x-follows-from: [POS-76249]
---

# Scope

Every database in `packages/3-targets`. One that lacks a part leaves out its number. In the folder of MySQL, `1-mysql` and `2-mariadb` each have such a set, and `3-live-tests` has the tests that run on both

# Presented in

* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
