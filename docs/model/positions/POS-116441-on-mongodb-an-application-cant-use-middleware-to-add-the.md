---
type: Position
description: "On MongoDB, an application can't use middleware to add the condition that keeps the data of its customers apart."
x-follows-from: [POS-57951, POS-92282]
---

# Scope

Every application on MongoDB whose data belongs to several tenants, such as customers. A middleware there can still change the values of parameters, stop a query or answer it (POS-85076)

# Presented in

* [Queries](../../design/subjects/queries.md)
