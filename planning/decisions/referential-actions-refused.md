---
type: Decision
title: "Referential actions are refused"
description: "An earlier decision, replaced the same day."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T09:48:42Z" }
status: deprecated
superseded_by: /decisions/referential-actions.md
---

# Referential actions are refused (replaced)

Replaced on 2026-12-24, the day it was made, by [Referential actions are accepted, never carried out](referential-actions.md).

The Prisma 6 reader was to keep refusing any schema with `onDelete` or `onUpdate`. The reason was that the contract must not hold what Prisma 8 doesn't honour. That principle stands. It was applied to the wrong thing: accepting a schema doesn't require recording the action.

`NoAction` was refused as well, because Prisma 6 treats it like `Restrict` on MongoDB, so accepting it in silence would have dropped a protection. The warning now covers it.
