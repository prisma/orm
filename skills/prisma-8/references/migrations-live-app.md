# Prisma 8 — Change Stored Data in an App People Use

> **Done means: every existing record is in its new form, people can correct it, nobody using the app got an error, and the old values are gone only if the app's owner agreed.**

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

- **The contract source is `prisma6Schema`:** Prisma 6 owns the database. Keep the order of the deploys, but use its `db push`, then `contract emit` and `db sign`; no migration commands. These convert no records: before deploy 2, run a script the owner agreed to. Its updates must match the old value it read.
- **Nobody uses the app yet:** the owner says so, or has just created the project with you. The project alone can't show it, because a host's dashboard can hold the deploy command. Then use `references/migrations.md` (`--convert` for a change of type). That overwrites the only copy, so if the database holds real records, first ask the owner about the values that don't convert, and ask as in *Clean up* before you delete any.
- **The deploy runs `db migrate` without `--to`,** or Composer's `targetRef` is `@contract`: read `references/migrations-live-app-cases.md` § *A deploy without a ref* first. With no `migrations/` folder, set up migrations first (`references/migration-model.md`).
- **The app is on SQLite, MySQL or MariaDB:** the conversion is written another way (`references/migrations-live-app-cases.md` § *SQLite and MySQL*).
- **MongoDB:** the order of the deploys and the questions to the owner are the same. The files here are for Postgres (for MongoDB, `references/migrations.md` § *Mongo*), and nobody has tried this route there: rehearse it on a copy first.
- **A field goes without a replacement, gets stricter (required, unique, or a fixed list such as an enum), or a whole model goes:** `references/migrations-live-app-cases.md`.
- **Only the name changes:** change it in the contract and the code, and keep the stored name with `@@map` or `@map`. No migration. A variant that shares its base model's table: `references/migrations-live-app-cases.md` § *Rename a variant*.
- **Safe in one deploy:** a new table, a new optional field, a new field with `@default`, unless it is unique and the default would give every existing row the same value. A required field with only `@onCreate` is not: the running version's client doesn't fill it.
- **This route:** a new type, a new form, or a new meaning, such as an amount from whole units to cents, or a different stored value for an enum member.
- **Anything else:** after the migration, does every query the running version sends still succeed and mean the same, and does the schema still accept every value it writes? If not, it takes several deploys.

## From one deploy to the next

**Before deploy 1, whether or not the owner has asked for the change to go online, ask two things in one message:**

- What should happen to the values that don't convert? List them if you can see the records.
- If you have no access to the live database: may you open a temporary connection, only to look, and remove it afterwards (`references/migrations-live-app-cases.md` § *Look at the live database*)? Listing those values and the checks in *Is it done?* need it.

If no answer comes, or a no to the connection, go on: keep the new field optional until the values are settled, since the old field still holds them. Do deploys 1 and 2 when the owner asks for them, say in the report what you couldn't list or check, and don't start the clean-up.

**Until the owner asks for the change to go online, prepare only deploy 1.** Tell them that nothing is online yet, and that a second deploy right after it converts the existing records.

**Once they have asked, do deploy 1 and then deploy 2: two separate deploys, without stopping in between.** Until deploy 2 no record is converted, so don't report the change as done. If many people write to the table all the time, choose a quieter moment for both. Otherwise don't wait for one. **After deploy 2, stop:** tell the owner what is live, and ask before anything is deleted.

**With staging, a yes counts only for the environment the owner named; production needs its own.** With a yes for staging only, do deploys 1 and 2 there and stop. With a yes for both environments, bring each deploy to production before the next one reaches staging: deploy 1 to staging, deploy 1 to production, deploy 2 to staging, deploy 2 to production. If staging already has both, `migration ref set production staging` runs both on production at once, while the version from before deploy 1 still writes only the old field. In that case, start production with deploy 1 alone: on a branch from deploy 1's commit, run `prisma migration ref set production <deploy 1's migration dir>`, commit the ref, and deploy that commit.

**Before each next deploy to an environment, check two things there.** The new version works: use the app, because a host can report a crashed one as running. Without a login, see that a public page answers, read the service's logs (`prisma service logs <service>`), say so in the report, and go on. And every older version is gone, of each service that writes to the table, because a row it writes after the conversion stays wrong:

- **Prisma Compute:** go on only when `prisma service version list <service>` (with `--branch` outside production) shows no version but the live one as `running` or `stopping`. If another stays `running`, ask the owner whether you may stop it (`prisma service version stop <version id>`). In the list's last column, the live version has `true` (`yes` in a terminal). If none has it, stop nothing and ask the owner: the command takes a live version offline without a question.
- **Another host:** see in its dashboard that the last old instance has stopped, or ask the owner to look. If nobody can, wait until the public address answers only with the new version, and from then on longer than the app's longest request or job. That doesn't show an old background worker: if the app has one, ask the owner to check that it has stopped, and don't start deploy 2 before.

Where you pause, note in the project what is live and what comes next.

## Deploy 1: add the new field

Change the contract, run `prisma contract emit`, plan with `prisma migration plan --from <ref> --name <name>`, and point the deploy's ref at it in the same commit as the code: `prisma migration ref set <ref> <migration dir>`. Without that, the new version starts without its column.

**One of the two fields decides, and the app computes the other from it.** Until deploy 2 that is the old field. Don't let people edit the new one yet, although it is what the owner asked for: the conversion would overwrite what they enter. If they already can, deploy 2 must fill only what is empty (`references/migrations-live-app-cases.md` § *People can already edit the new field*). On every create, and whenever the old field changes, the app computes the new one by the same rules as the conversion in deploy 2, and never as NULL if deploy 2 makes it required.

## Deploy 2: convert the existing records (backfill, data transform, data migration)

Old values that don't convert become empty without a warning if the new field is optional, and stop the migration if it is required. When a conversion can only guess, fill in the best guess and don't wait: the old field still holds the original. Keep a list of the records you guessed, because no count finds them.

**No field changes,** because the old field is optional already and the new one stays optional. `migration plan` finds nothing, so:

1. `prisma migration new --from <ref> --name <name>`, while the emitted contract is that ref's contract.
2. Fill in its `migration.ts` as below, with an `invariantId` no other migration has used.
3. Run the file with `node`, as described below it.
4. `prisma migration ref invariant add <ref> <invariantId>`. Without it, `db migrate` says "Already up to date", converts nothing, and the clean-up deletes the values. Every environment's ref needs it when it is to deploy this migration, and not before (`MIGRATION.NO_INVARIANT_PATH`): `migration ref set <other-ref> <ref>` copies the ids, but setting a ref to a migration doesn't.
5. `prisma db migrate --to <ref>` must report the migration as applied.

```typescript
// migrations/app/20260515T1200_convert_event_duration/migration.ts
import pgvector from '@prisma/orm-extension-pgvector/runtime'; // leave out if the app's own client passes no extensions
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

**Then run it: `node <migration dir>/migration.ts`,** after every edit. `db migrate` reads only the `ops.json` that this writes, and says nothing when that is older: the deploy succeeds and converts nothing. `prisma migration show <migration dir>` must list a `Data transform`.

**A field changes too,** as it always does when the old one is required: make the old one optional in the contract and emit; `prisma migration plan --from <ref> --name <name>` writes the file, no `invariantId` is needed, and the ref moves as in deploy 1. Add the same client, definitions and transform (its `invariantId` can go), and put the transform before the planned `this.dropNotNull(...)`, which locks the table until the migration ends.

If the new field becomes required, plan with `--backfill Event.durationMinutes`. In the file it writes, add the client and the definitions, and put the `check` and `run` above in place of the two placeholders; change nothing else. In both cases run the file with `node` and check it with `migration show`, as above.

- **`differs` finds every row where the two differ, not only the empty ones,** because while deploy 1 rolled out the old version still changed and cleared the old field alone.
- **`newValue` is the conversion.** For a plain copy it returns `f.duration`. `.returns(...)` takes the new field's `codecId` from `contract.json`. Double every backslash: a single one is not always sent as you typed it (`\n` becomes a line break, `\$` only `$`), with no error. Match the whole value: matching only the start turns `1.5 h` into 1, and no check notices.
- **Several new fields:** compare each of them, and join the conditions with `fns.or`.
- **Try it on an empty Postgres database,** in a container, on a local server, or, if the owner agrees, a temporary hosted one (`references/database-connection.md`), because only a database checks the SQL. `prisma db migrate --to <migration dir>^ --db <url>` brings it to the point before the conversion. Insert made-up awkward rows (empty, NULL, in an unexpected form, already changed). Then make a temporary ref, `prisma migration ref set try <ref>`, which takes the ids of your ref but not its policies, run `prisma db migrate --to try --db <url>`, read the rows, and remove it with `prisma migration ref delete try`.
- **On a busy table it can fail,** and then it changes nothing: deploy again. Or it succeeds, and a few requests of the app fail.

In this deploy the app still writes the old field, for deploy 1's version: the closest value it can hold, and never NULL if it was required.

## Is it done?

Use the running app, read some rows, and count what didn't convert: `SELECT count(*) FROM "Event" WHERE "duration" IS NOT NULL AND "durationMinutes" IS NULL`. With several new fields, count the rows where any is empty.

**Also read the rows where the new value isn't what the conversion gives,** even if you saw the old version go. If it did write after the conversion, only the old field is right there, and the clean-up would delete it:

```sql
SELECT "id", "duration", "durationMinutes" FROM "Event"
WHERE "durationMinutes" IS DISTINCT FROM substring("duration" from '^\s*(\d+)\s*min\s*$')::int4;
```

A row is explained when its old value is what the app writes from the new one: somebody corrected it, as they will after a guess, and the owner needn't see it. Show the owner the others, and correct only the ones they confirm, in the app or in a new migration (`references/migrations-live-app-cases.md` § *Correct single records*). Don't run the whole conversion again: it would undo people's corrections.

Then tell the owner that it is done, which records need a value from them, and which were guessed.

## Clean up: deploys 3 and 4

Before the old field leaves the contract, settle this for every environment's database, in order:

1. **Does its policy allow the drop?** `prisma migration status --db <url>` or `prisma migration ref policy show <ref>` shows it. A database with `data-loss-forbidden` refuses the drop, and every later migration with it. Don't suggest changing the policy: whoever set it chose to keep the data.
2. **What would be lost?** Without access to the database, ask for it again, or stop here. Run the count and the query of *Is it done?* again, and look at the rows.
3. **Does the owner agree?** Tell them, in their words, which old values will be deleted for good and what holds them now, show them the guessed records and any row you can't explain, and wait for a yes. Ask even when the count is zero: it doesn't show a value that lost a part.

If the policy forbids it or the owner says no, stop here: keep the old field in the contract as optional, stop writing it in the next deploy, and tell the owner that the column stays.

**Deploy 3:** take the old field out of the contract and the code, and emit. Only then does no query name the column, `create` and `update` included. Plan the drop with `prisma migration plan --from <ref> --name <name> --delete Event.duration` and commit it, but leave the ref where it is. Until deploy 4, one `CONTRACT.SIGNATURE_MISMATCH` warning per client is expected. Don't `db sign`: it would record the drop as done, and the column would stay. Don't run `db migrate` without `--to <ref>`: it would run the drop.

**Deploy 4:** point the ref at that migration. It can wait for the next change; plan that one with `--from` the migration that drops the column.

## Rolling back

Go back one version only, and don't put back `migrations/`. First read `references/migrations-live-app-cases.md` § *Go back a version*.

## Checklist

- [ ] `migration show` listed the conversion before deploy 2.
- [ ] Before the old field left the contract: every database allows the drop, the count and the rows that differ are explained, and the owner said yes.
