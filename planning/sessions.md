---
type: Guide
title: "Sessions"
description: "Which session has which project, and its branch."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:08:56Z" }
stale_after: "2026-12-26"
---

# Sessions

Who has what, last updated 2026-12-24. This file goes stale by itself: check it against Linear, GitHub and Orca. The sessions run in Orca on Will's agent server; a workspace has the name of its branch without the prefix.

| Role or project | Session | Branch | Brief |
| --- | --- | --- | --- |
| Coordinator | ringo-64 | `planning/mongodb-ga` | [for-agents.md](for-agents.md) |
| Product manager | none, a helper of the coordinator | none | [product-manager.md](product-manager.md) |
| 1.1 Contract fields | kurtz-37 | `wmadden-electric/mongo-contract-fields` | [contract-fields.md](briefs/contract-fields.md) |
| 1.2 Migration files | ceres-98 | `wmadden-electric/mongo-migration-values` | [migration-values.md](briefs/migration-values.md) |
| 1.4 Client API | ragnar-94 | `wmadden-electric/mongo-client-api` | [client-api.md](briefs/client-api.md) |
| 1.11 Implied indexes | geronimo-11 | `wmadden-electric/mongo-implied-indexes` | [implied-indexes.md](briefs/implied-indexes.md) |
| 3.1 Transactions | vader-75 | `wmadden-electric/mongo-transactions` | [transactions.md](briefs/transactions.md) |
| 1.6 Document reads | luthien-77 | `wmadden-electric/mongo-document-reads` | [document-reads.md](briefs/document-reads.md) |
| 1.8 Driver and server versions | parmenides-35 | `wmadden-electric/mongo-server-versions` | [server-versions.md](briefs/server-versions.md) |
| 1.10 ORM wrong data | zhenghe-92 | `wmadden-electric/mongo-orm-wrong-data` | [orm-wrong-data.md](briefs/orm-wrong-data.md) |
| 2.1 Prisma 6 reader | neville-65 | `wmadden-electric/mongo-prisma6-reader` | [prisma6-reader.md](briefs/prisma6-reader.md) |

A project's branch, pull requests and Linear project hold its work. If its session is gone, start a new one from its branch with the same brief and a note saying where the work stands. A branch that isn't on GitHub yet holds nothing that was worth keeping, or its session has not pushed: look in its workspace.

Transactions were Alexey Orlenko's until 2026-12-24. We build them now. He has been told only by a comment on his old Linear project.
