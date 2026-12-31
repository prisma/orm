---
type: Position
description: "Deno isn't supported, and faults that are specific to it won't be corrected."
x-follows-from: [ASM-632268]
---

# Scope

Prisma 8, since December 2026. Prisma ORM doesn't check for Deno or refuse to run on it, but some commands fail there, such as `orm init`

# Presented in

* [Supported platforms](../../design/subjects/supported-platforms.md)
