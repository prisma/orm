---
type: Position
description: "Before `orm init` replaces the config, the contract source, `db.ts` or the short reference, the user must type the name of the project's folder, or a script must pass it with `--confirm`."
x-follows-from: [POS-26728]
---

# Scope

Every run in a project that has one of these files. `--yes` isn't enough. The settings for TypeScript and Git, `package.json` and `.env.example` need no consent

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
