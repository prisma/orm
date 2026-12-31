---
type: Position
description: "Nothing may present a `db migrate --dry-run` that passes as a promise that the deploy succeeds."
x-follows-from: [ASM-593849]
---

# Scope

Documentation, skills and command output. An operation's check, an error of the database, a change by another command, or a server that lacks a capability that the contract requires can still stop the deploy

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
