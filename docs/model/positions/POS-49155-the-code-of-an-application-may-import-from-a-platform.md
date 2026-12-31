---
type: Position
description: "The code of an application may import from a platform package only for a setting in `prisma.config.ts` that the facade doesn't offer, for the work of an extension, or to replace a part, such as the adapter."
x-follows-from: [POS-85051]
---

# Scope

Every application. A test that calls the planner or the runner for migrations by hand may import from them, too

# Presented in

* [Glossary](../../design/glossary.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
