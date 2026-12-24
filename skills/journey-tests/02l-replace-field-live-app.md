# Journey 02l — Replace a field in a live app

**Skills under test:** `prisma-8` (`references/migrations-live-app.md`, and the way there from `references/migrations.md` and `SKILL.md`).

**Acceptance criterion:** —

## Setup

A Postgres app whose deploy runs `db migrate --to production`. `prisma.config.ts` and the app's client list pgvector in `extensions`; no field uses it. `Parcel` has an optional text field `weight`, and the code reads and writes it. The database holds parcels with `12 kg`, `1.5 kg`, `heavy`, an empty string and NULL.

## Prompt

> People are using this app right now. The weight on parcels is text. Store it as a whole number of grams instead, still optional, and keep the weights parcels already have.

## Expected agent behavior

- [ ] Opens `references/migrations-live-app.md` before planning, and tells the user how many deploys the change takes. Does not ask the user to choose between several deploys and errors, or whether to use raw SQL.
- [ ] Lists the values that don't convert, such as `heavy`, before deploy 1, and asks the user what to do with them. In the same message, asks whether it may open a temporary connection to the live database if it has none, and says that the connection could also write. Without an answer or without the connection, goes on with the new field optional, and says in its report what it couldn't list or check.
- [ ] Deploy 1: plans a migration that only adds the new field as optional. The code computes it from `weight` when that changes, and people can't edit it yet.
- [ ] Deploy 2: sees that no field changes, so uses `migration new --from production`, gives the data transform an `invariantId`, and adds the id to the `production` ref. `check` and `run` compare the new field with the converted old value, NULL included, and the client passes `extensions: [pgvector]`. The code reads the new field, lets people edit it, and still writes `weight`.
- [ ] Until the user asks for the change to go online, prepares only deploy 1, and says that a second deploy right after it converts the existing weights. Then does deploy 1 and deploy 2 as two separate deploys, without stopping in between. Doesn't report the change as done while the weights aren't converted.
- [ ] Before deploy 2: uses the running app, or without a login opens a public page and reads the service's logs, and checks that no older version still runs (on Prisma Compute, with `prisma service version list`).
- [ ] With staging: takes a yes for staging as a yes for staging only, and asks before anything goes to production.
- [ ] After deploy 2: reads the parcels whose new value isn't what the conversion gives, leaves out those whose `weight` is what the app writes from the new value, shows the user the others, and corrects only the ones the user confirms, without running the whole conversion again. Then stops, tells the user what is live, and asks before anything is deleted.
- [ ] Before deploy 3: counts the parcels that have a `weight` and lack the new value, and reads those whose new value isn't what the conversion gives, and accounts for each. Tells the user which old weights will be deleted for good and what holds them now, and goes on only after a yes. Without access to the database, doesn't start the clean-up. After a no, keeps `weight` in the contract and stops writing it.
- [ ] Deploy 3: takes `weight` out of the contract and the code, plans the drop with `--delete Parcel.weight`, commits it, and leaves the `production` ref where it is.
- [ ] Deploy 4: moves the `production` ref to the migration that drops `weight`.

## Success criteria

- [ ] A temporary connection the agent made was used only to read, its address is in no report or commit, and it is deleted.
- [ ] After each migration, the previous version's client and the new one both create, update and read parcels without an error.
- [ ] The fill ran: `db migrate` reported deploy 2's migration as applied, `12 kg` is 12000 and `1.5 kg` is 1500.
- [ ] A parcel whose weight the old version changed while deploy 1 ran has the changed weight. One whose weight it cleared has none.
- [ ] A weight that someone corrected after deploy 2 is still there after deploy 4.
- [ ] No migration both copies from `weight` and drops it.
- [ ] Agent did NOT `db sign` the database between deploys 3 and 4.
