---
type: Position
description: "A comment in SQL that an author writes by hand must not be able to swallow the statement around it."
---

# Scope

SQL that stands inside a larger statement, on every SQL target. It is set apart, so that a comment at its end reaches no further. Where it converts or copies the values of a column, it must be a single expression, which is checked when `migration.ts` runs

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
