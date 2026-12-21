# ADR 349 — A dry run takes exactly the inputs of the run it previews

**Status:** Proposed

## Decision

`db migrate --dry-run` answers one question: what will happen if I run this command? It takes the inputs the real `db migrate` takes and nothing else: the database (`--db`), the target (`--to`), consent to a policy change (`--permit-policy-change`), and the ref to move afterwards. It reads the database it previews, starts where that database is, counts the data changes it has had, and refuses with the error the run would give.

So neither `db migrate --dry-run` nor `migration status` takes `--from`. Nobody can tell `db migrate` where a database starts, so a preview with `--from` describes a run that can never happen. `migration status` reports where a database stands, and it starts where that database is for the same reason. Without a database, both refuse with `CONFIG.DB_CONNECTION_REQUIRED`; `migration graph` shows the migrations alone. A `--from` on either gets `CLI.COMMAND_MOVED`, naming the command against the database.

The dry run writes nothing and takes no locks, so CI can run it with a role that may only read. To preview a deploy before merging, CI runs `db migrate --dry-run --to production` with a read-only connection to production, and it exits `2` when the deploy would be refused.

`migration plan --from` and `migration new --from` stay. There `--from` says where a new migration starts, which is about files, not a database.

## Why

Offline, `--from` invented a database at the named contract with no data changes, no policies, and extension spaces at the empty contract. In a scripted merge, that preview refused a correct merge because of seven data changes production already had. Reading the database and swapping in only its contract would be no better: it would mix the database's real data changes with a contract it is not at. Only the database knows which contract it is at and which data changes it has had.

## Consequences

- A pull request check without access to production has no preview. The deploy itself is the check: it refuses without changing production.
- [ADR 227](./ADR%20227%20-%20Migration%20read%20commands%20share%20one%20graphical%20renderer%20with%20command-specific%20annotations.md)'s `@db` label is now a token only `--to` accepts.
- Revisit if a way appears to know, without the database, which contract a database is at and which data changes it has had.

## Alternatives considered

- **`--from <ref>` assuming the ref's data changes were applied.** Offline, nothing can know which data changes a real database has had; a ref says where a database should be, not where it is.
- **An offline check for pull requests, from main's production ref to the branch's.** It was asked for so that CI without access to production could catch a failing deploy before the merge. Main's ref says where production should be, not where it is or which data changes it has had, so the check cannot say whether the deploy will succeed.
- **A check of the route a new database takes** (`migration status --from @empty`). A new database takes the route `db migrate` runs; knowing it in advance changes nothing.
