# Prisma 8 — Change a Live App's Schema

> **A deploy migrates while the previous version of the app still serves people. Make every migration work for the version that is running and for the one it ships with.**

## When to Use

- Renaming, removing, replacing or retyping a field or model, changing what its values mean, making a field required, or adding a required one, in an app people are using.

## When Not to Use

- How to write a migration step → `references/migrations.md`.
- A deploy was refused, or what a migration on `main` did has to change, when that is safe in one deploy → `references/deployed-migrations.md`.

## Workflow — Change the schema of an app people are using

This is a one-safe-path case: another order breaks the app or loses values.

**Does anyone use the app?** The project alone can't show that nobody does, because a host's dashboard can hold the deploy command and the database address. If the user says that nobody uses it yet, or has just created the project with you, one deploy is enough, and copying values is simplest as two migrations: one that fills, and a later one that drops. If the database holds records, run the fill, count and ask (*Before deploy 3*), then run the drop. Otherwise assume people do.

**Where does the deploy go?** Read its `db migrate` command, or Composer's `targetRef`.

- `--to <ref>`, or a ref's name: follow the table.
- No `--to`, or `@contract`: it goes to the emitted contract. Read *A deploy to the emitted contract* below before the table.
- There is no `migrations/` folder: set up migrations first (`references/migration-model.md`).

The deploy runs its migrations before it starts the new version, so each has to work for both. For a change not listed here, ask: after the migration, does every query the running version sends still succeed and mean the same, and does the schema still accept every value it writes? If not, split the change. Tell the user how many deploys it needs.

- **Safe in one deploy:** a new table, a new optional field, a new field with `@default`, unless it is unique and the default would give every existing row the same value. A required field with only `@onCreate` is not: the client fills it, and the running version's client doesn't know it.
- **A new name for a model or field:** change it in the contract and the code, and keep the stored name with `@@map` or `@map`. No migration. A variant that shares its base model's table has no stored name of its own: rename it, keep its value in `@@base`, and don't add `@@map`, which would move its rows.
- **Several deploys:** removing a field or a model, since the running version's SQL names every field of its contract; making one required, or adding a required one without `@default`; changing its type; or changing what its values mean, such as an amount from whole units to cents, or a different stored value for an enum member.

To replace a field, or change its type or meaning, add a new field beside it. **One of the two is the source of truth, and the app computes the other from it.** Until deploy 2 that is the old field: nobody can enter or correct the new one yet, and the app writes it only when the old one changes. From deploy 2 on it is the new field. In deploys 1 and 2, point the deploy's ref at the new migration in the same commit as the code (`prisma migration ref set <ref> <migration dir>`), or the new version starts without its column. For `Order.address` becoming `Order.shippingAddress`:

| Deploy | Migration | App code |
| --- | --- | --- |
| 1 | Adds `shippingAddress` as optional | Reads `address`. On every create, and whenever `address` changes, computes `shippingAddress` from it by the same rules as deploy 2's fill, never as NULL if deploy 2 makes it required |
| 2 | Fills `shippingAddress` from `address`, makes it required if it should be, and makes `address` optional, so that deploy 3's version can create rows without it | Reads `shippingAddress`, and people can edit it. Still writes `address` for deploy 1's version: the closest value it can hold, and never NULL if it was required |
| 3 | None. **First settle whether the old values may go** (*Before deploy 3*). Take `address` out of the contract: only then does no query name the column, `create` and `update` included. Plan the migration that drops it and commit it, but leave the deploy's ref where it is | Neither writes nor reads `address` |
| 4 | Point the ref at the migration from deploy 3 | No change |

Each deploy starts when the one before has replaced every instance of the old version, in each environment separately. Bring a deploy to production before the next one reaches staging: after all four on staging, `migration ref set production staging` would run them on production at once.

### Deploy 2: the fill

| Deploy 2 | How to write the migration |
| --- | --- |
| Changes a field, as it always does when the old one is required | `migration plan --from <ref> --name <name>`. If the new field becomes required, add `--backfill Order.shippingAddress` and replace only the two placeholders. If not, add the data transform yourself, before `dropNotNull`, which locks the table until the migration ends |
| Changes no field, because the old one was already optional and the new one stays optional | `migration plan` finds nothing. Use `migration new`, with an `invariantId` that the ref of every environment requires when it deploys the fill (`references/migrations.md` § *Workflow — Author a migration by hand*). Without the id the deploy succeeds, the fill never runs, and deploy 4 deletes the values |

Fill every row where the two differ, not only the empty ones, because while deploy 1 rolled out the old version still changed and cleared `address` alone. On Postgres, with `db` from `references/migrations.md` § *Workflow — Fill a placeholder*, write the new value and the condition once, above the class. The condition treats NULL as a value:

```ts
type Args = Parameters<Parameters<ReturnType<typeof db.public.Order.update>['where']>[0]>;
const newValue = (...[f, fns]: Args) => f.address;
const differs = (...[f, fns]: Args) => fns.raw`${f.shippingAddress} IS DISTINCT FROM ${newValue(f, fns)}`.returns({ codecId: 'pg/bool@1', nullable: false });

// in the data transform
check: () => db.public.Order.select('id').where(differs).limit(1),
run: () => db.public.Order.update((f, fns) => ({ shippingAddress: newValue(f, fns) })).where(differs),
```

If the new value is computed, only `newValue` changes: it returns an `fns.raw` expression, as `width` does in `references/migrations.md` § *Which tool to write a step with*. Use this `check` even where that section shows a stricter one: you settle the values that don't convert before the deploy, so they must not stop it. When several fields replace one, compare each of them and join the conditions with `fns.or`. Before deploy 2, list the values that don't convert, and ask the user what to do with them: they become empty without a warning if the new field is optional, and stop the migration if it is required.

If people could already edit the new field, fill only the empty rows, and tell the user that rows the old version changed need checking.

Run deploy 2 when few people are writing to the table. A request that updates a row being filled can deadlock with the migration, and Postgres then stops one of the two. A stopped migration changes nothing: deploy again.

### Before deploy 3: may the old values go?

For every environment's database, in this order:

1. **Does its policy allow the drop?** `prisma migration status --db <url>` or `prisma migration ref policy show <ref>` shows it. A database with `data-loss-forbidden` refuses the drop, and every later migration with it. Don't suggest changing the policy: whoever set it chose to keep the data.
2. **What would be lost?** Run this on the live database, or give it to the user to run: `SELECT count(*) FROM "Order" WHERE "address" IS NOT NULL AND "shippingAddress" IS NULL`. When several fields replace one, count the rows where any of them is empty; when none does, the rows where the old field isn't NULL; for a model, every row of its table (for a variant in its base's table, its own rows). Look at the rows: for a replaced field, each was missed by the fill, didn't convert, or was cleared since.
3. **Does the user agree?** Tell them, in their words, which old values, or how many records, will be deleted for good and what holds them now, show them any row you can't explain, and wait for a yes. Ask even when the count is zero: a conversion can lose part of a value, and the count doesn't show it.

If the policy forbids it or the user says no, stop after deploy 2: keep `address` in the contract as optional, stop writing it in the next deploy, and tell the user that the column stays.

### Rolling back

Go back one version only, because each migration is safe only for the version just before it, and after deploy 4 not to a version that has the old field. Put back the app's code and contract, but keep `migrations/` as it is, refs included: the database doesn't go back, and with the old ref `db migrate` refuses (`MIGRATION.PATH_UNREACHABLE`). Don't follow its advice to plan a reverse migration, which would drop data. If deploy 1's version comes back, count again: it can store an old value that doesn't convert.

### Other cases

- **To keep the old field's name**, as after a type change, rename the new field with `@map`, but only after deploy 4.
- **Between deploys 3 and 4**, one `CONTRACT.SIGNATURE_MISMATCH` warning per client is expected. Don't `db sign`: it would record the drop as done, and the column would stay. Don't run `db migrate` without `--to <ref>`: it would run the drop. Plan the next change with `--from` the migration that drops the column.
- **Fewer steps for less.** Removing a field is deploys 3 and 4, after one that makes it optional if it is required and has no `@default`. Making a field required, or adding a required one, is deploys 1 and 2 without the old field.
- **Removing a model** is deploys 3 and 4 too. The table is still there after deploy 3, so one deploy before it takes out what would make the new version fail:
  - Take the model's own relations out of the contract, but keep their foreign key fields, if a foreign key would refuse to delete a row it points to. Until deploy 3 has finished, such a delete succeeds and leaves the model's rows behind. One with `onDelete: Cascade` or `SetNull` doesn't refuse, so leave that relation in.
  - Make a required field of another model that references it optional, or that model's creates fail. The field then leaves the contract together with the model. A join model whose key holds the reference goes together with the model too. Its relations to models that stay follow the first point.
- **SQLite and MySQL:** the condition is `"shippingAddress" IS NOT "address"` on SQLite and ``NOT (`shippingAddress` <=> `address`)`` on MySQL. On MySQL, and on SQLite when deploy 2 changes no field, the fill is a `rawSql` step (`references/migrations.md` § *Rows in a `rawSql` step (SQLite and MySQL)*). On MySQL `migration plan` can't make a column optional, so write deploy 2 with `migration new`.

### A deploy to the emitted contract

Deploys 1 and 2 are as in the table, with no ref to move. A fill that changes no field needs a deploy to a ref: without `--to`, `db migrate` skips it.

- **Deploy 3** (after *Before deploy 3*) would run the drop if `address` left the contract. Keep it there, stop reading and writing it, and give every query that reads or returns an `Order` a `.select(...)` without it. Two calls read every column anyway, so leave them out: `.distinct(...)` on `Order`, and connecting or creating an `Order` through another model's relation callback (set the foreign key instead).
- **Deploy 4:** take `address` out of the contract and plan the drop.
- **Rolling back:** skip the deploy's migrate step.

## What Prisma 8 doesn't do yet

- **Replace a model by copying its rows into a new table while people use the app.** This skill has no tested route: the fill would also have to delete the rows the old version deleted, and new `autoincrement()` ids collide with the copied ones. Workaround: copy while nobody uses the app. A new name needs no copy. File a feature request via `references/feedback.md`.
- **Move a variant to or from a table of its own while people use the app.** This skill has no tested way for a version of the app to write both. Workaround: apply the move while nobody uses the app (`references/migrations.md` § *A variant that gains or loses a table of its own*). File a feature request via `references/feedback.md`.

## Checklist

- [ ] Each migration works for the version that is running, and each deploy waits for the one before.
- [ ] Before a field or a model leaves the contract: every database allows the drop, the count of values or records it would lose is explained, and the user said yes to deleting them.
