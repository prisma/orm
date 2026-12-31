---
type: Position
description: "`pnpm lint:deps` must fail if an import within an internal package breaks the rules for domain, layer and plane, or if a source file has no entry or more than one in `architecture.config.json`."
x-follows-from: [POS-97040]
---

# Scope

Every internal package, also in CI. Of the rules for imports between internal packages, the command checks only the numbers of the folders of a database, that no database depends on another, and that the framework names no target package. The others hold there without a check. The command has further checks, for example that only facades export names of other packages

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
