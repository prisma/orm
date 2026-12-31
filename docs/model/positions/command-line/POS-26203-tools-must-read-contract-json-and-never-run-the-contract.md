---
type: Position
description: "Tools must read `contract.json`, and never run the contract source, also if it is in TypeScript."
x-follows-from: [POS-84006]
---

# Scope

The commands that plan migrations, or that change or check a database, such as `db update` and `db verify`, and Studio and hosted services. `contract emit` and `contract print` read the source, because this is their task. Commands still load `prisma.config.ts`, and `db migrate` evaluates `migration.ts` for a check

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
