# Research behind the plan

Made on 2026-12-24 by four agents, against `main` at `a992a9c81c`. Each file says for every finding whether it was run or only read. It is a snapshot: check a finding against the code before acting on it.

| File | What it answers |
| --- | --- |
| [inventory/ga-bar.md](inventory/ga-bar.md) | What PostgreSQL had to pass, and where MongoDB stands: 29 requirements, of which 9 hold, 8 hold in part and 12 don't. Also an audit of the public API |
| [inventory/contract-and-upgrade.md](inventory/contract-and-upgrade.md) | Contract, Prisma 6 upgrade, migrations, stored formats |
| [inventory/queries.md](inventory/queries.md) | What the client offers against Prisma 6 and PostgreSQL, polymorphism, transactions |
| [inventory/tickets.md](inventory/tickets.md) | Every open MongoDB ticket checked against the code, and which can be closed |
| [lessons-from-postgres-ga.md](lessons-from-postgres-ga.md) | What the PostgreSQL GA coordinator would keep and change |
| [reproductions/](reproductions/) | The scripts and schemas that reproduced the defects. Paths in them point to one machine; change them before running. They use packages built from `main` at `a992a9c81c`. `wip/drive/mongodb-ga/scratch*` in the inventory means this folder |

## Corrections since

Two suggestions in `inventory/contract-and-upgrade.md` don't stand:

- It suggests accepting `NoAction`, "which Prisma 8 already does". Prisma 6 treats `NoAction` like `Restrict` on MongoDB, so accepting it drops a protection.
- It treats every refusal of the Prisma 6 reader as a gap to close. The reader translates what the contract can already say and refuses the rest. See [decisions.md](../decisions.md).

- It says the contract cannot hold a many-to-many relation by id lists (U6), as does `queries.md`, 3.2. It can: an ordinary to-many relation from the list field to the id works with `include` on `main`, run by project 2.1.

- `inventory/tickets.md` covers the GitHub issues about Prisma 8 only. The older ones are in [older-github-issues.md](older-github-issues.md).

## Not verified by anyone

Atlas, a sharded cluster, a standalone server, MongoDB 8.0, version 8 of the driver, the speed of `include`, `prisma orm init` under each package manager, and upgrading from `8.0.1-ea.0`.
