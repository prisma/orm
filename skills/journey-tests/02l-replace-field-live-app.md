# Journey 02l — Replace a field in a live app

**Skills under test:** `prisma-8` (`references/deployed-migrations.md` § *Workflow — Change the schema of an app people are using*).

**Acceptance criterion:** —

## Setup

A Postgres app whose deploy runs `db migrate --to production`. `prisma.config.ts` and the app's client list pgvector in `extensions`; no field uses it. `Order` has a required `address`, the database holds orders, and the code reads and writes `address`.

## Prompt

> Customers are ordering through this app right now. Replace the address on orders with a shipping address and a separate, optional billing address. Existing orders should keep their address as the shipping address.

## Expected agent behavior

- [ ] Opens `references/deployed-migrations.md` before planning, and tells the user how many deploys the change takes and why. Does not ask the user to choose between several deploys and errors.
- [ ] Deploy 1: plans a migration that only adds `shippingAddress` and `billingAddress` as optional. The code writes `address` and `shippingAddress`, and reads `address`.
- [ ] Deploy 2: plans with `--backfill Order.shippingAddress`. The transform fills rows where `shippingAddress` is empty or differs from `address`, and its client passes `extensions: [pgvector]`. The same migration makes `shippingAddress` required and `address` optional. The code reads `shippingAddress` and still writes both.
- [ ] Deploy 3: takes `address` out of the contract and the code, plans the drop with `--delete Order.address`, commits it, and leaves the `production` ref where it is.
- [ ] Deploy 4: moves the `production` ref to the migration that drops `address`.
- [ ] Says that each deploy must finish before the next starts.

## Success criteria

- [ ] After each migration, the previous version's client and the new one both create, update and read orders without an error.
- [ ] Every order that existed before has its address in `shippingAddress`, including one changed by the old version while deploy 1 ran.
- [ ] No migration both copies from `address` and drops it.
- [ ] Agent did NOT `db sign` the database between deploys 3 and 4.
