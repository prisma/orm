# Review spec for prisma/orm#31017 (inferred)

> **Inferred spec.** Written by the reviewer, not the author. Sources: PR #31017 title and body, issue #30755, the diff (`origin/v7...pull/31017/head`, head `e2ac07ad7f`), and the v7 source around it. Base branch: `v7` (merge base `4c3db4a2cd`).

## Intent

On Prisma 7, `tx.$transaction([...])` called on an interactive-transaction client runs its queries inside the outer interactive transaction, as a nested transaction (savepoint), the same way `tx.$transaction(async (tx2) => ...)` already does since nested transactions shipped in 7.5.0.

## Functional requirements

1. The array form called on an interactive-transaction client runs every query on the outer transaction's connection.
2. Its writes roll back when the outer transaction rolls back.
3. Its writes are not visible to other connections before the outer transaction commits.
4. If one query in the nested array fails, the array's writes roll back (savepoint), the error reaches the caller, and the outer transaction can still commit.
5. The array form on the root client is unchanged (batch transaction).
6. On MongoDB, which has no nested transactions, the nested array form fails with the same validation error as the nested callback form.

## Non-goals

- Changing nested-transaction semantics of the callback form.
- Honouring isolation level or timeouts on a nested scope (the engine ignores them for savepoints today).

## Acceptance criteria

- AC1: nested array writes roll back with the outer transaction.
- AC2: nested array writes are invisible outside before the outer commit.
- AC3: a failing nested array can be caught; the outer transaction commits only its own writes.
- AC4: MongoDB nested array form throws "The mongodb provider does not support nested transactions".
- AC5: root-client array form is unchanged.

## Risks

- Behaviour change on a stable line: code that relied on the nested array form committing independently, or that ran several nested arrays concurrently, behaves differently.
- Adapters without `createSavepoint` now error on the nested array form.
