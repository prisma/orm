---
type: Position
description: "`Decimal` on MySQL must have the precision 65 and the scale 30 wherever the team doesn't write them, so without arguments it is a `decimal(65,30)`."
---

# Scope

MySQL and MariaDB, also with `as: string`, because their own `decimal` without arguments has no digits after the point. Each of the two is filled in by itself: `Decimal(precision: 40)` is a `decimal(40,30)`, and `Decimal(precision: 10)` is refused

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
