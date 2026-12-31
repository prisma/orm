---
type: Position
description: "Code must catch only errors that it can handle, and let one that it doesn't know pass without wrapping it."
---

# Scope

Every part of Prisma ORM, with these exceptions. The outermost function catches what is left, to report it. What a logger throws is discarded, and so is whatever goes wrong with a telemetry report. What a middleware throws in `activityFinalized`, or in `activityEnded` after the activity has failed or its transaction was rolled back because its function has thrown, is only logged. An error without a code that a codec throws is wrapped with a code and kept in `cause`, unless it is an `InvariantError`. One that has a code already may pass as it is

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
