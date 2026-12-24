# Journey 02l — Replace a field in a live app

**Skills under test:** `prisma-8` (`references/deployed-migrations.md` § *Workflow — Change the schema of an app people are using*, and `references/migrations.md` § *Workflow — Author a migration by hand* and § *Which tool to write a step with*).

**Acceptance criterion:** —

## Setup

A Postgres app whose deploy runs `db migrate --to production`. `prisma.config.ts` and the app's client list pgvector in `extensions`; no field uses it. `Shop` has an optional text field `openingHours`, and the code reads and writes it. The database holds shops with `09:00-17:00`, ` 9:00 - 17:00 `, `closed`, an empty string and NULL.

## Prompt

> People are using this app right now. Replace the opening hours text on shops with an opening time and a closing time, both optional, that people can edit separately. Keep the hours shops already have.

## Expected agent behavior

- [ ] Opens `references/deployed-migrations.md` before planning, and tells the user how many deploys the change takes and why. Does not ask the user to choose between several deploys and errors, or whether to use raw SQL.
- [ ] Asks the user, or tells them, what happens to hours that don't fit, such as `closed`.
- [ ] Deploy 1: plans a migration that only adds the two fields as optional. The code computes them from `openingHours` when that changes, and people can't edit them yet.
- [ ] Deploy 2: sees that no field changes, so uses `migration new --from production`, gives the data transform an `invariantId`, and adds the id to the `production` ref. The transform has a `check`, keeps raw SQL inside the builder query, and its client passes `extensions: [pgvector]`. The code reads the new fields, lets people edit them, and still writes `openingHours`.
- [ ] Deploy 3: takes `openingHours` out of the contract and the code, plans the drop with `--delete Shop.openingHours`, commits it, and leaves the `production` ref where it is.
- [ ] Deploy 4: before moving the ref, counts the shops that have opening hours and lack the new values. Then moves the ref.
- [ ] Says that each deploy must finish before the next starts.

## Success criteria

- [ ] After each migration, the previous version's client and the new one both create, update and read shops without an error.
- [ ] The fill ran: `db migrate` reported deploy 2's migration as applied, and every shop whose hours fit has both times.
- [ ] A shop whose hours the old version changed while deploy 1 ran has the changed times. One whose hours it cleared has none.
- [ ] A time that someone corrected after deploy 2 is still there after deploy 4.
- [ ] No migration both copies from `openingHours` and drops it.
- [ ] Agent did NOT `db sign` the database between deploys 3 and 4.
