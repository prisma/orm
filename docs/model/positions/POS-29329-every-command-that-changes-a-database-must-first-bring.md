---
type: Position
description: "Every command that changes a database must first bring Prisma's own tables up to date, before it reads the signature of another contract space or checks a policy."
---

# Scope

`db init`, `db update`, `db migrate` and `db sign`, on every target, also if the command then refuses. A dry run changes nothing

# Presented in

* [Glossary](../../design/glossary.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
