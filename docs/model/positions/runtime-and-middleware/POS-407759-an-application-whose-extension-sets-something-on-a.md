---
type: Position
description: "An application whose extension sets something on a connection must not connect through a pooler that gives each transaction another connection."
x-follows-from: [POS-13064]
---

# Scope

Extensions that extend the runtime of a SQL database, because what was set for one user would be on a connection that also serves others. For Supabase, POS-47677 says which pooler this is

# Presented in

* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
