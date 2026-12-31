---
type: Position
description: "A command must have the user's consent before it replaces or removes the contract source of a project or a file that `orm init` has generated."
---

# Scope

Every command, with these exceptions: `contract infer` replaces a contract source that is unchanged since `orm init` (POS-11215), `contract print --output` replaces the file that the user has named, unless it is the contract source, the config or an emitted file, which it refuses (POS-39393), and `orm init` replaces an existing `.env.example`. The last two warn (POS-90983). `contract emit` writes `contract.json`, `contract.d.ts` and the files of the extensions under `migrations/` without asking, and `contract format` changes the layout of the Prisma schema in its files, because they are made for this. Migrations, refs and snapshots, which other commands write, aren't meant

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
