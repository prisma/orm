---
type: Position
description: "The client must not change the setting `lc_monetary`, and the team has to make sure that the database prints amounts as in `$1,234.56`."
x-follows-from: [POS-18073, POS-716732]
---

# Scope

PostgreSQL, for columns of the type `money`, because some poolers refuse a connection that asks for the setting. `C`, `POSIX` and `en_US` print this form. It has to be right before the first write. The commands of Prisma ORM set `lc_monetary=C` themselves when they read a schema or run a migration

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
