---
type: Position
description: "`orm init` must never change an existing `.env` file, and may create one only if the user asks for it."
---

# Scope

Every project. The user asks for it with `--write-env`, or by saying "yes" to the question. The new file has the same content as `.env.example`, with a placeholder for the address of the database. If the user asks for it and there is a `.env` already, the command leaves it as it is and warns

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
