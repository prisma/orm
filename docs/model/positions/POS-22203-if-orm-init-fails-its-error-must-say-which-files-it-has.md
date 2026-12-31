---
type: Position
description: "If `orm init` fails, its error must say which files it has written, removed or renamed, what it has installed as far as it knows, and what the user can do next."
---

# Scope

Every failure after something was changed. The command then exits with `2`. If the user cancels a question after the first installation, it exits with `3`, and says how to remove the packages. If a signal ends it, such as Ctrl+C during an installation, this information can be missing

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
