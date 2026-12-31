---
type: Position
description: "The runtime must read the contract signature only once, before its first statement or before it takes a connection to hold, whichever comes first."
---

# Scope

Every runtime for a SQL database, unless the application has turned the check off with `verifyContractSignature: false`. A client such as `db` has one runtime. With the serverless client, each connection has its own, so each reads the signature once. The runtime with which the Supabase extension queries Supabase's own tables doesn't read it. If the database can't be reached, this doesn't count, and the next use makes the check

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
