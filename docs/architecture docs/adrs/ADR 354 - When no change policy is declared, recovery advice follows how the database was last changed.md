# ADR 354 — When no change policy is declared, recovery advice follows how the database was last changed

**Status:** Accepted
**Date:** 2026-12-24
**Amends:** [ADR 320 — Databases record a change policy and a data protection policy](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## At a glance

A team changes its production database only with migrations. Nobody has declared a change policy for it. After production ran a migration, its author deleted it and planned the change again, ending at a different contract. No migration on disk leads to or from the contract production is at any more, so the next deploy is refused. The refusal's last action says how to bring the database back:

```text
→ Only if 20261013T0910_waiting_list was planned again under another name, or deleted on purpose: this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author migrations that bring it back onto the graph: …
```

In short: if this database's history must be kept, author migrations. The error says so because a migration changed this database last. If `db update` had changed it last, the error would advise previewing `db update`.

## Decision

There are two ways to bring such a database back: `db update`, and authored migrations ([ADR 307](ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)). The error, and the warning `migration status` gives for the same database, advise one of them. The change policy, which says how a database may be changed, decides when somebody declared one: its value `migrate` permits migrations, and `reconcile` permits `db update`. Otherwise the ledger decides, the database's record of what changed it ([ADR 228](ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)). The first row that applies wins:

| What is found | Advice |
| --- | --- |
| The database records only `migrate` | Author migrations |
| The database records only `reconcile` | Preview `db update` |
| The command's ref declares a change policy without `reconcile` | Author migrations |
| The command's ref declares a change policy with `reconcile`, alone or beside `migrate` | Preview `db update` |
| The ledger's last row is a `db update` or `db init` | Preview `db update` |
| The ledger's last row is a migration | Author migrations |
| The ledger is empty or cannot be read | Author migrations, the safer way when nothing is known |

The table does not apply in three cases. When the policies cannot be read, the error asks for that to be repaired first, in place of this advice. When the database is already at the target, or `db update` cannot reach the target, the advice is always to author migrations.

This is advice only. What a database permits stays as ADR 320 says: one that records no change policy permits both ways, so `db update` still runs on it.

## Why

ADR 320 had the advice follow the policy in force. For a database with no declared policy that is the default, which permits both ways. So every database for which nobody declared a policy would be told to use `db update`, production included. `db update` drops what the target contract does not have, and it leaves no migration behind. The default says what is permitted when nobody chose; it does not say how the database is used. The last change in the ledger is the best evidence there is.

A record of both ways does not decide, because nobody may have chosen it. When a run records a ref's policies, it stores every setting and fills in the ones the ref leaves out. So a database whose ref declares only that data must not be lost also records both `migrate` and `reconcile`. In a ref, both values are there only because somebody wrote them. That team permits `db update`, which is the shorter way.

## Consequences

- One case is served badly: a production database with no declared policy, changed once by hand with `db update`, is offered the preview of another. The preview shows what it would drop, and the advice says to run it only if nobody needs that.
- A preview or staging database that a migration changed last gets the longer way. The advice says it does not apply to a database whose history does not need to be kept; the reference documentation and the skill name `db update` for that case.
- `db sign` writes no ledger row, so a database signed by hand counts as changed by whatever changed it before.

## Alternatives considered

- **The policy in force decides, the default included.** Rejected: it advises `db update` for databases that only migrations have changed.
- **Any migration in the ledger decides for migrations.** Rejected: a development database that ever ran `db migrate` would always get the longer way, although `db update` is how it is changed.
