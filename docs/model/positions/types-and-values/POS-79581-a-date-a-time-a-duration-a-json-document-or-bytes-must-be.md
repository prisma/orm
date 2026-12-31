---
type: Position
description: "A date, a time, a duration, a JSON document or bytes must be written in a Prisma schema with a tag that names the type of the text, and not as text in quotes."
---

# Scope

Every such value in a schema for Prisma 8, with one exception: on MongoDB, a calendar date (`Date`) is written as text in quotes, because the tag `date` there means a moment. Types whose values are text, such as `varchar` and `uuid`, take text in quotes. In the schema of an earlier Prisma version, such defaults are in quotes, and Prisma ORM reads them as that version meant them

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
