---
type: Position
description: "Whoever reviews a migration has to look for what nobody was asked about: the removal of row-level security, a new or looser row-level security policy, and whatever somebody has written by hand."
x-follows-from: [POS-13400, POS-54708, POS-69727, POS-70927]
---

# Scope

Every migration. `migration plan` and `db migrate` ask about none of it, and the data protection policy lets a new or looser row-level security policy pass even if more people then see the rows. Written by hand are raw SQL and changes of data, which Prisma ORM doesn't read, so they can lose data or remove row-level security unnoticed

# Presented in

* [Principles](../../design/principles.md)
* [Command line](../../design/subjects/command-line.md)
* [The change policy and the data protection policy](../../design/subjects/migrations/policies.md)
