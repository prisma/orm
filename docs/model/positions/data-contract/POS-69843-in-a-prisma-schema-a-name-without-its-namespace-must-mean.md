---
type: Position
description: "In a Prisma schema, a name without its namespace must mean the nearest declaration: in the same namespace, then at the top level, then among the types of the target and the extensions."
---

# Scope

Every name in a Prisma schema. The name of a mixin after `+` never means a type: there, the supplied mixins such as `postgres18` come last. Other namespaces are never searched

# Presented in

* [Glossary](../../../design/glossary.md)
* [Prisma Schema Language](../../../design/subjects/data-contract/prisma-schema-language.md)
