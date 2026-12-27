# Contracts 8.0.1 wrote that `defineContract` now refuses

The published packages `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 wrote every file under `8.0.1/`, on 2026-12-24. Each folder holds a contract with a model or relation the builder no longer accepts. A later release refuses the source, but must still read these files, plan from them and run on them.

| Folder | What the contract holds |
| --- | --- |
| `self-embedding` | `Node`, stored in `nodes`, embeds a list of `Node` |
| `embedding-each-other` | `Folder`, stored in `folders`, embeds a list of `File`, which embeds a `Folder` |
| `embedded-with-own-collection` | `Post` embeds `User`, which is stored in `users` |
| `variant-embed-clash` | `Task` and its variant `Bug` each embed a model through a relation named `notes`; the validator describes only the base's |
| `variant-embed` | Only the variant `Bug` embeds a model, stored as `bug_reports`; the validator describes it, and the ORM leaves it out of the rows it reads |
| `embedded-without-owner` | `Post` embeds `Comment`, which names no owner |
| `owned-with-collection` | `Comment` has the owner `Post` and the collection `comments`, and no relation points at it |
| `reference-to-owned` | `Post` refers with `{ from, to }` to `Comment`, which has the owner `Post` and no collection |
| `root-without-collection` | `Comment` has neither an owner nor a collection, is listed in `roots`, and `Post` refers to it. The ORM stores it in a collection named `Comment`, which the contract does not list |

In each folder, `contract.json` is the first contract, and `next/contract.json` adds an optional field `note` to the first model. `migrations/app/init/ops.json` is the release's plan from an empty database, and `migrations/app/add-note/ops.json` its plan from the first contract to the second.

Never edit, format or write these files again: they would then show what the code writes today, and prove nothing.
