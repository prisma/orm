---
changes:
  - id: caught-statement-failure-rejects-transaction
    summary: |
      On PostgreSQL and Supabase, `db.transaction(...)` rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED` when PostgreSQL refused a statement sent on `tx` and the callback caught the error and returned. It used to resolve, although PostgreSQL had rolled the transaction back and saved nothing.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\btransaction\s*[(<]'
---

## `caught-statement-failure-rejects-transaction`

This applies only to PostgreSQL and Supabase. Look inside each `transaction(...)` callback, and in the functions it passes `tx` to, for a statement on `tx` whose error is caught without being thrown again: a `try`/`catch`, a `.catch(...)` or `Promise.allSettled(...)`. For example:

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Order.create({ id, total });
  try {
    await tx.orm.public.Customer.create({ email });
  } catch {
    // the customer already exists
  }
});
```

When the second statement fails, PostgreSQL aborts the whole transaction. The call used to resolve, but the order was not saved either. It now rejects. This also affects a callback that had nothing to lose, such as one that tries a single insert, catches the duplicate and returns `false`: it used to resolve with that value, and it needs the same change.

If the transaction should go on without the failed statement, run that statement in a nested transaction and catch the error outside the nested call, for the failure you expect only:

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Order.create({ id, total });
  try {
    await tx.transaction((inner) => inner.orm.public.Customer.create({ email }));
  } catch (error) {
    // Your constraint's name: <table>_<column>_key unless the schema or a migration names it.
    // The table has the model's name, case included, unless @@map sets another.
    const alreadyExists = error instanceof Error && 'constraint' in error && error.constraint === 'Customer_email_key';
    if (!alreadyExists) throw error;
  }
});
```

Replace `Promise.allSettled(...)` over statements on `tx` with nested transactions that run one after another, each awaited before the next starts. While one is open, `tx` refuses other work with `RUNTIME.TRANSACTION_SUSPENDED`, and `allSettled` would hide that the work was not done.

If the failure should undo everything, remove the `catch`, or throw the error again. An ORM write of several statements, such as a create with a nested relation, already runs in a savepoint of its own and needs no change.
