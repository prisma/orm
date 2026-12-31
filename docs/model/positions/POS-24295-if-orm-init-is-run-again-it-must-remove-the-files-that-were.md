---
type: Position
description: "If `orm init` is run again, it must remove the files that were emitted from the contract source, such as `contract.json`, and emit them again."
---

# Scope

Every run in a project that has been set up already, after the user's consent (POS-81420), for example to change to another database. With `--skip-install`, the command removes them and doesn't emit, so they are missing until the user runs `contract emit`

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
