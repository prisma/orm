---
type: Position
description: "No command may write a ref that points to the empty contract, or delete a ref because a run ended there."
---

# Scope

`migration ref set` and `db migrate --advance-ref <name>` refuse it. Without this flag, `db migrate` leaves `db` as it is. It warns if a `db` ref exists, the connection comes from `prisma.config.ts` and `--no-advance-ref` isn't given

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
