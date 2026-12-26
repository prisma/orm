---
changes:
  - id: savepoint-waits-for-earlier-statements
    summary: |
      A nested transaction now opens only after the database has answered the statements sent on the enclosing transaction before it, and `connection.transaction()` begins only after those sent on that connection. A middleware hook that runs before its statement is answered, and awaits a nested transaction on the statement's own transaction, worked before and now waits for itself: until the transaction's timeout, or for ever when there is none.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(activityStarted|beforeEncode|onQuery|onExecute)\b[\s\S]*\.transaction\('
---

## `savepoint-waits-for-earlier-statements`

The runtime gives a middleware no transaction, so this concerns only a middleware that gets hold of one itself, for example through `AsyncLocalStorage`. In each file matched by `detection`, look at the hooks `activityStarted`, `beforeEncode`, `intercept.onQuery` and `intercept.onExecute`. If one awaits `transaction()` on the transaction its statement runs on, or an ORM write of several statements there, such as a create with a nested create, move that work to `activityEnded`. That hook runs after the database has answered:

```ts
// before
async beforeEncode(plan) {
  if (isAuditStatement(plan)) return;
  await currentTransaction().transaction((inner) => writeAuditRow(inner, plan));
},
// after
async activityEnded(activity) {
  if (activity.kind !== 'statement' || isAuditStatement(activity.plan)) return;
  await currentTransaction().transaction((inner) => writeAuditRow(inner, activity.plan));
},
```

A hook that sends a single statement on the transaction needs no change.
