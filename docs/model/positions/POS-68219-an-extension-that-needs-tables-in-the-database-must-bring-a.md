---
type: Position
description: "An extension that needs tables in the database must bring a contract of its own that describes them, and the migrations that create them."
---

# Scope

Extensions whose package installs something in the database. If a service creates the tables, as Supabase does, the extension brings a contract without migrations. An extension that creates nothing has no contract

# Presented in

* [Principles](../../design/principles.md)
* [Data contract](../../design/subjects/data-contract.md)
* [Extensions](../../design/subjects/extensions.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
* [Migrations](../../design/subjects/migrations.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
