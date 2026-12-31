---
type: Position
description: "`orm init` must install the facade before it writes the project's files, because they come from it."
x-follows-from: [POS-36316]
---

# Scope

Every run, except with `--skip-install`: the facade must then be installed already. Only a setting of the package manager is written before the installation

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
