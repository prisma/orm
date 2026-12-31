---
type: Position
description: "The refusal of a database that lacks a capability must suggest no command, and advise to upgrade the database or to remove the capability from the contract."
x-serves: [PRI-814297]
---

# Scope

Every command that checks the capabilities, because no command can upgrade a server. For a key that no known version provides, it advises only to remove it. For a database that is older than the oldest supported version, it advises only to upgrade, and if the version can't be read, to check the connection

# Presented in

* [Glossary](../../../design/glossary.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Errors](../../../design/subjects/errors.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
