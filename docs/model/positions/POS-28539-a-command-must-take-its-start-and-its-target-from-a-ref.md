---
type: Position
description: "A command must take its start and its target from a ref, `contract.json`, the signature or a flag, and never choose them by the shape of the graph."
x-follows-from: [POS-92386]
---

# Scope

Every command of the subject Migrations. There are two exceptions. Without a ref and without `--from`, the first plan of a project starts at the empty contract. And advice for a plan can start where migrations end: for a plan to the present contract, those that continue from the contract of the database; for a database that is empty or has no signature, those that continue from the empty contract, whatever the target; if the start is a ref outside the graph, or the database can't be read, at any end of the graph; and if the start is a hash outside the graph, or `migration plan` has neither a `db` ref nor `--from`, also at any end, but only if no ref in the graph can be named. For a database whose signature is outside the graph, POS-10450 applies

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
