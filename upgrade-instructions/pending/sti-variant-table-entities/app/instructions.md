---
changes:
  - id: sti-variant-table-entities-refused
    summary: |
      On PostgreSQL, a single-table variant (a model with `@@base` and no `@@map`) can no longer have `@@rls` or be the `target` of a policy: `prisma contract emit` reports `PSL_TABLE_ENTITY_ON_STI_VARIANT`. Declare `@@rls` on the base model, target the base model, and limit each policy to the rows of the variant. Row-level security then applies to every row of the table: if the base model did not have it before, roles also need policies for the rows that do not belong to the variant.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@\s*rls\b'
---

## `sti-variant-table-entities-refused`

This applies to a PostgreSQL schema with `@@rls` on a single-table variant: a model with `@@base(Base, "value")` and no `@@map` (single-table inheritance). `prisma contract emit` now refuses this `@@rls`, and every policy that has the variant as its `target`, with `PSL_TABLE_ENTITY_ON_STI_VARIANT`. Until now, both were stored in the contract for a table named after the variant. That table normally does not exist, so they had no effect in the database. Each error names the base model to use instead. If the command does not report this code, there is nothing to change.

The rows of a single-table variant are in the table of its base model, together with the rows of the base and of its other variants. PostgreSQL turns row-level security on for a whole table, so `@@rls` and the policies belong on the base model. To cover only the rows of one variant, a policy needs a condition on the discriminator column.

In this example, `Staff` and `Guest` are single-table variants of `Person`, and the application connects as the role `app_user`:

```diff
 model Person {
   id   Int    @id
   kind String

   @@discriminator(kind)
   @@map("person")
+  @@rls
 }

 model Staff {
   badge String?

   @@base(Person, "staff")
-  @@rls
 }

 model Guest {
   host String?

   @@base(Person, "guest")
 }

 policy_select read_staff {
-  target = Staff
+  target = Person
   roles  = [app_user]
-  using  = sql`badge IS NOT NULL`
+  using  = sql`kind = 'staff' AND (badge IS NOT NULL)`
 }
+
+policy_all use_other_people {
+  target    = Person
+  roles     = [app_user]
+  using     = sql`kind <> 'staff'`
+  withCheck = sql`kind <> 'staff'`
+}
```

Row-level security now applies to every row of `person`, and `app_user` can do only what a policy allows, even if it could do more before:

- **Staff rows:** `read_staff` lets it read those that have a badge. It cannot create, change or delete any, because no policy allows it.
- **All other rows:** `use_other_people` is new, and lets it read, create, change and delete them.

### Change the schema

First check which role the application connects as. Row-level security does not limit superusers, roles with `BYPASSRLS`, the owner of the table, and roles that inherit the privileges of the owner. If the application connects as one of these, no policy limits it, so let it connect as another role. In `psql`, `\dt person` shows the owner of the table, and `\du` the attributes of each role.

Then do this for each base model that the errors name. The conditions to write, and what to do with `@@map` on a policy, are below the steps.

1. **Move `@@rls` from the variants to the base model.** If a variant gets it from a mixin, replace the `+Mixin` line in that variant with all members of the mixin except `@@rls`.
2. **Move the policies that the errors name.** Set `target` to the base model, and limit the conditions to the rows of the variant. They take effect only now, so check that they allow what you want.
3. **If the base model had no `@@rls`, add policies for the other rows**, as `use_other_people` does. The other rows are all rows except those of the variants that the errors name. If they name `Staff` and `Contractor`, the condition is `kind NOT IN ('staff', 'contractor')`. The table can already have policies for these rows that the schema does not show; `\dp person` lists all its policies. Do not add one like `use_other_people` on top of those, because it would allow more.
4. **If the base model already had `@@rls`, check the policies that it had.** They apply to the rows of the variant too, and one policy that allows a row is enough, unless a policy with `permissive = false` refuses it. For example, a `policy_select` on `Person` with ``using = sql`true` `` lets its roles read every staff row, with or without a badge. If a policy allows staff rows and must not, change it as the third row of the table shows.
5. **Check that each role can do what it must, and no more:**
   - A role needs a policy for each command that it runs, or a `policy_all`, for the rows that it uses. A policy with `permissive = false` does not count, because it only refuses rows. `\dp person` also shows which roles have privileges on the table.
   - If a role must do more with staff rows than the moved policies allow, add a policy for just that, such as a `policy_insert` with ``withCheck = sql`kind = 'staff'` ``.
   - To update or delete rows, or to create them with `create()`, which returns the new row, a role also needs a policy that lets it read these rows. With the `policy_insert` above, `create()` still fails for staff without a badge, because `read_staff` does not let `app_user` read them.
   - A role that can update staff rows and other rows can also turn one into the other, because PostgreSQL checks the old row and the new row separately. If it must not do that, [take away its right to update `kind`](#keep-a-role-from-changing-the-kind-of-a-row).

| Policy | Write in `using` and in `withCheck`, where the policy has them |
| --- | --- |
| Moved from the variant | `kind = 'staff' AND (old condition)` |
| Moved from the variant, with `permissive = false` | `kind <> 'staff' OR (old condition)`, so that it refuses only staff rows |
| Of the base model, when it must not allow staff rows | `kind <> 'staff' AND (old condition)` |
| Of the base model, with `permissive = false` | No change, because it only refuses rows. If it must not refuse staff rows: `kind = 'staff' OR (old condition)` |

- `'staff'` is the value in `@@base`, and `kind` is the column of the field in `@@discriminator`. This column is never null, so `kind <> 'staff'` covers every other row. The conditions are SQL, so use the name of the column, not of the field: `person_kind = 'staff'` for a field `personKind String @map("person_kind")`. A name with capital letters needs double quotes: `"personKind" = 'staff'`.
- If a policy that you moved or changed has `@@map`, which sets its name in the database, remove that `@@map`. For a policy that has one, Prisma compares the conditions in the schema with the text that PostgreSQL prints. PostgreSQL writes them in its own form, so Prisma would report a difference that is not there.

### Change the database

Run `prisma contract emit`. In the database, the name of a policy ends in a hash of its contents. So a policy that you changed gets a new name, and its old version stays in force until it is dropped.

Who makes the change depends on the control policy of the base model, the setting that says how much of its table Prisma manages. It comes from `@@control` on the model, or else from `defaultControlPolicy` in `prisma.config.ts`. A default of `external` wins over `@@control`.

- **`managed`, the default:** run `prisma migration plan` and `prisma db migrate`, or `prisma db update` in a project without migrations. They make the whole change and drop the old versions.
- **`tolerated`, `external` or `observed`:** make the change yourself, as described below. Then run the same commands: they find it already made, and record the new contract. On such a table they never drop a policy, and on an `external` or `observed` table they do not create one either.

To make the change yourself, on every database:

1. Run `prisma db verify --schema-only`. It names what is missing: `database/public/person` when row-level security is off, and each policy, such as `database/public/person/read_staff_c0348c26`.
2. Look for old versions with `\dp person`, which lists the policies of the table. The old version of a policy has the same name with another hash, or the name that was in `@@map`. A policy that you moved from a variant normally has none. Look also for policies that the schema does not show: with row-level security on, they apply too. Drop one that allows more than it must. On a `tolerated` table the commands fail while there is such a policy, so drop it or add it to the schema.
3. In one transaction, turn row-level security on, create each missing policy under its name from step 1, and drop each old version, with a statement such as `DROP POLICY "read_all_1f0c2ab9" ON "public"."person";`. Write the operation, the roles and the conditions exactly as in the schema, and `AS RESTRICTIVE` for a policy with `permissive = false`. For a policy without `@@map`, `prisma db verify` compares only the name, so it does not notice a mistake.

In the example there is no old version to drop, so the whole change is:

```sql
BEGIN;
ALTER TABLE "public"."person" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read_staff_c0348c26" ON "public"."person" AS PERMISSIVE FOR SELECT TO app_user
  USING (kind = 'staff' AND (badge IS NOT NULL));
CREATE POLICY "use_other_people_aaea4944" ON "public"."person" AS PERMISSIVE FOR ALL TO app_user
  USING (kind <> 'staff') WITH CHECK (kind <> 'staff');
COMMIT;
```

### Keep a role from changing the kind of a row

If a role can update staff rows and other rows, but must not turn one into the other, let it update every column except `kind`. Prisma never grants or revokes privileges, so run this yourself, whatever the control policy, and grant each column that you add later:

```sql
REVOKE UPDATE ON "public"."person" FROM app_user;
GRANT UPDATE (id, badge, host) ON "public"."person" TO app_user;
```

If the role also has `UPDATE` through another role or through `PUBLIC`, revoke it there too, and grant it to the other roles that need it.

After that, an `upsert()` with `update: {}` fails, because Prisma sets `kind` to its own value when there is nothing else to set. Set the field that the row is found by instead, with the value from `create`: for `create: { id: 1, host: 'Ann' }`, write `update: { id: 1 }`.

### Test the policies

`prisma contract emit` does not check the conditions. Test them as each role that the application uses, for example after `SET ROLE app_user`. Row-level security does not limit a superuser or the owner of the table, so a test as one of them shows nothing. In the example, a `SELECT` returns the staff with a badge and all other people, an `INSERT` of a staff row fails, and an `UPDATE` of one changes no rows. PostgreSQL gives no error for rows that no policy lets a role read, so a missing policy looks like missing data.
