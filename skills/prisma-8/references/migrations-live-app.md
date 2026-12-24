# Prisma 8 — Change Stored Data in an App People Use

> **Done means: every existing record is in its new form, people can correct it, nobody using the app got an error, and the old values are gone only if the app's owner agreed.**

Check it by counting what didn't convert, reading some rows, and using the running app.

A deploy runs its migrations while the previous version of the app still serves people. So a field that gets a new form is replaced in four deploys. For `Event.duration`, text such as `90 min`, that becomes the number `Event.durationMinutes`:

| Deploy | Migration | App |
| --- | --- | --- |
| 1 | Adds the new field, optional | Reads the old field, writes both; people can't edit the new one yet |
| 2 | Converts the existing records (the backfill) and makes the old field optional | Reads the new field, people can edit it, writes both |
| 3 | None: the drop is planned, but the deploy's ref stays where it is | Uses only the new field |
| 4 | Drops the old field | No change |

This is a one-safe-path case: another order breaks the app or loses values.

**After deploy 2 the owner has what they asked for. Deploys 3 and 4 only clean up, and need the owner's yes.** The owner is the person you work for. Tell them how many deploys it takes; don't ask them about SQL or whether to accept errors.

## Is this your route?

- **Nobody uses the app yet:** the owner says so, or has just created the project with you. The project alone can't show it, because a host's dashboard can hold the deploy command and the database address. Then use `references/migrations.md` (`--convert` for a change of type). That overwrites the only copy, so if the database holds real records, first list the values that don't convert and ask the owner what to do with them; ask as in *Clean up* before you delete any. If the owner hasn't said it, assume that people use the app.
- **The deploy runs `db migrate` without `--to`,** or Composer's `targetRef` is `@contract`: read `references/migrations-live-app-cases.md` § *A deploy without a ref* first. With no `migrations/` folder, set up migrations first (`references/migration-model.md`).
- **The app is on SQLite or MySQL:** the conversion is written another way (`references/migrations-live-app-cases.md` § *SQLite and MySQL*).
- **MongoDB:** the old version still serves people there too, so the order of the deploys and the questions to the owner are the same reasoning. The files here are for Postgres (`references/migrations.md` § *Mongo* shows a transform), and nobody has tried this route on MongoDB: rehearse it on a copy first.
- **A field goes without a replacement, gets stricter (required, unique, or a fixed list such as an enum), or a whole model goes:** `references/migrations-live-app-cases.md`.
- **Only the name changes:** change it in the contract and the code, and keep the stored name with `@@map` or `@map`. No migration. A variant that shares its base model's table has no stored name of its own: rename it, keep its value in `@@base`, and don't add `@@map`, which would move its rows.
- **Safe in one deploy:** a new table, a new optional field, a new field with `@default`, unless it is unique and the default would give every existing row the same value. A required field with only `@onCreate` is not: the client fills it, and the running version's client doesn't know it.
- **This route:** a new type, a new form, or a new meaning, such as an amount from whole units to cents, or a different stored value for an enum member.
- **Anything else:** after the migration, does every query the running version sends still succeed and mean the same, and does the schema still accept every value it writes? If not, it takes several deploys.

Each deploy starts when the one before has replaced every instance of the old version, in each environment separately. Bring a deploy to production before the next one reaches staging: after all four on staging, `migration ref set production staging` would run them on production at once. So stop after each one: tell the owner what is live and what comes next, and write it in the project where the next session finds it, since that can be days later and another agent.

## Deploy 1: add the new field

Change the contract, run `prisma contract emit`, plan with `prisma migration plan --from <ref> --name <name>`, and point the deploy's ref at it in the same commit as the code: `prisma migration ref set <ref> <migration dir>`. Without that, the new version starts without its column.

**One of the two fields decides, and the app computes the other from it.** Until deploy 2 that is the old field. Don't let people edit the new one yet, although it is what the owner asked for: the conversion would overwrite what they enter. If they already can, deploy 2 must fill only what is empty (`references/migrations-live-app-cases.md` § *People can already edit the new field*). On every create, and whenever the old field changes, the app computes the new one by the same rules as the conversion in deploy 2, and never as NULL if deploy 2 makes it required.

## Deploy 2: convert the existing records (backfill, data transform, data migration)

First list the old values that don't convert, and ask the owner what to do with them. They become empty without a warning if the new field is optional, and stop the migration if it is required. When a conversion can only guess, fill in the best guess and don't wait: the old field still holds the original, and people can correct the new one. Keep a list of the records you guessed: a guess isn't empty, so no count finds it.

**No field changes,** because the old field is optional already and the new one stays optional. `migration plan` finds nothing, so:

1. `prisma migration new --from <ref> --name <name>`, while the emitted contract is that ref's contract.
2. Fill in its `migration.ts` as below, with an `invariantId` no other migration has used.
3. Run the file with `node`, as described below it.
4. `prisma migration ref invariant add <ref> <invariantId>`. Without the id on the ref, `db migrate` converts nothing and only warns, a Prisma Composer deploy doesn't even warn, and the clean-up deletes the values. Every environment's ref needs it when it is to deploy this migration: `migration ref set <other-ref> <ref>` copies the ids, but setting a ref to a migration doesn't.
5. `prisma db migrate --to <ref>` must report the migration as applied.

```typescript
// migrations/app/20260515T1200_convert_event_duration/migration.ts
import pgvector from '@prisma/orm-extension-pgvector/runtime';
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract as End, Contract as Start } from '../../snapshots/93f07d1b…c9e1e5a2/contract';
import endContract from '../../snapshots/93f07d1b…c9e1e5a2/contract.json' with { type: 'json' };
import startContract from '../../snapshots/93f07d1b…c9e1e5a2/contract.json' with { type: 'json' };

const { sql: db } = postgres({
  contract: contractFromJson<End>(endContract),
  extensions: [pgvector], // the list the app's own client passes; leave out if it passes none
});

type Args = Parameters<Parameters<ReturnType<typeof db.public.Event.update>['where']>[0]>;
const newValue = (...[f, fns]: Args) =>
  fns.raw`substring(${f.duration} from '^\\s*(\\d+)\\s*min\\s*$')::int4`.returns({ codecId: 'pg/int4@1', nullable: true });
// not when people can already edit the new field: see references/migrations-live-app-cases.md
const differs = (...[f, fns]: Args) =>
  fns.raw`${f.durationMinutes} IS DISTINCT FROM ${newValue(f, fns)}`.returns({ codecId: 'pg/bool@1', nullable: false });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dataTransform(this.endContract, 'convert-event-duration', {
        invariantId: 'event-duration-converted',
        check: () => db.public.Event.select('id').where(differs).limit(1),
        run: () => db.public.Event.update((f, fns) => ({ durationMinutes: newValue(f, fns) })).where(differs),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
```

Keep the lines the command wrote, and add the client, the three definitions and the transform.

**Then run it: `node <migration dir>/migration.ts`,** after every edit. `db migrate` doesn't read this file but the `ops.json` that running it writes, and it says nothing when that is older: the deploy succeeds and converts nothing. `prisma migration show <migration dir>` must list a `Data transform`.

**A field changes too,** as it always does when the old one is required: make the old one optional in the contract and emit; `prisma migration plan --from <ref> --name <name>` writes the file, no `invariantId` is needed, and the ref moves as in deploy 1. Add the same client and definitions, and put the transform before the planned `dropNotNull`, which locks the table until the migration ends:

```typescript
    return [
      this.dataTransform(this.endContract, 'convert-event-duration', {
        check: () => db.public.Event.select('id').where(differs).limit(1),
        run: () => db.public.Event.update((f, fns) => ({ durationMinutes: newValue(f, fns) })).where(differs),
      }),
      this.dropNotNull({ schema: 'public', table: 'Event', column: 'duration' }), // as planned
    ];
```

If the new field becomes required, plan with `--backfill Event.durationMinutes`, and replace only the two placeholders, with this `check` and `run`. In both cases run the file with `node` and check it with `migration show`, as above: until then, its `ops.json` doesn't have your conversion.

- **`differs` finds every row where the two differ, not only the empty ones,** because while deploy 1 rolled out the old version still changed and cleared the old field alone.
- **`newValue` is the conversion.** For a plain copy it returns `f.duration`. `.returns(...)` takes the new field's `codecId` from `contract.json`. Double every backslash, because JavaScript can drop a single one with no error. Match the whole value: a pattern that matches only the start turns `1.5 h` into 1, and no check notices.
- **Several new fields:** compare each of them, and join the conditions with `fns.or`.
- **Try it on an empty Postgres database,** in a container, on a local server, or, if the owner agrees, a temporary hosted one (`references/database-connection.md`), because nothing checks the SQL before a database runs it. `prisma db migrate --to <migration dir>^ --db <url>` brings it to the point before the conversion. Insert made-up awkward rows (empty, NULL, in an unexpected form, already changed). Then make a temporary ref, `prisma migration ref set try <ref>`, which takes the ids of your ref but not its policies, run `prisma db migrate --to try --db <url>`, read the rows, and remove it with `prisma migration ref delete try`.
- **Deploy it when few people write to the table.** A request that updates a row being converted can deadlock with the migration, and Postgres then stops one of the two. A stopped migration changes nothing: deploy again.

From this deploy on, the new field decides, and people can edit it. The app still writes the old one for deploy 1's version: the closest value it can hold, and never NULL if it was required.

## Is it done?

Use the running app, read some rows, and count what didn't convert, on the live database or by giving the owner the query to run: `SELECT count(*) FROM "Event" WHERE "duration" IS NOT NULL AND "durationMinutes" IS NULL`. With several new fields, count the rows where any is empty. Each such row was missed, didn't convert, or was cleared since. Then tell the owner that it is done, which records need a value from them, and which were guessed.

## Clean up: deploys 3 and 4

The old field does no harm while it waits. Before it leaves the contract, settle this for every environment's database, in this order:

1. **Does its policy allow the drop?** `prisma migration status --db <url>` or `prisma migration ref policy show <ref>` shows it. A database with `data-loss-forbidden` refuses the drop, and every later migration with it. Don't suggest changing the policy: whoever set it chose to keep the data.
2. **What would be lost?** Run the count above again, and look at the rows.
3. **Does the owner agree?** Tell them, in their words, which old values will be deleted for good and what holds them now, show them the records you guessed and any row you can't explain, and wait for a yes. Ask even when the count is zero: a conversion can lose part of a value, and the count doesn't show it.

If the policy forbids it or the owner says no, stop here: keep the old field in the contract as optional, stop writing it in the next deploy, and tell the owner that the column stays.

**Deploy 3:** take the old field out of the contract and the code, and emit. Only then does no query name the column, `create` and `update` included. Plan the drop with `prisma migration plan --from <ref> --name <name> --delete Event.duration` and commit it, but leave the ref where it is. Until deploy 4, one `CONTRACT.SIGNATURE_MISMATCH` warning per client is expected. Don't `db sign`: it would record the drop as done, and the column would stay. Don't run `db migrate` without `--to <ref>`: it would run the drop.

**Deploy 4:** point the ref at that migration. It can wait for the next change; plan that one with `--from` the migration that drops the column.

## Rolling back

Go back one version only, because each migration is safe only for the version just before it, and after deploy 4 not to a version that has the old field. Put back the app's code and contract, but keep `migrations/` as it is, refs included: the database doesn't go back, and with the old ref `db migrate` refuses (`MIGRATION.PATH_UNREACHABLE`). Don't follow its advice to plan a reverse migration, which would drop data. If deploy 1's version comes back, count again: it can store an old value that doesn't convert.

## Checklist

- [ ] `migration show` listed the conversion before deploy 2.
- [ ] Every record is converted, or the owner has decided about it.
- [ ] People can correct the new values in the running app.
- [ ] Each deploy worked for the version that was running, and waited for the one before.
- [ ] Before the old field left the contract: every database allows the drop, the count is explained, and the owner said yes.
