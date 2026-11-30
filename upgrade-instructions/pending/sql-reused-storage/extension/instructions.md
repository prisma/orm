---
changes:
  - id: sql-target-plans-reused-storage
    summary: |
      A SQL target that implements the family's statement planning now plans the removal of a model or field whose storage a new one reuses. `StatementPlanningTarget` gains the required methods `dropColumnCalls` and `columnDependents`, and `StoredRewriteCalls` gains the required method `reusedTableCall`. `CallWithCompanions` is renamed `StatementPlanningCall`, `PlannedStoredRewrites.variantRows` is renamed `rowDeletions`, and `planStoredRewrites` requires a `storageRenames` input. A target built into Prisma needs no change.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bCallWithCompanions\b'
        - '\bStatementPlanningTarget\b'
        - '\bStoredRewriteCalls\b'
        - '\bvariantRows\b'
        - '\bplanStatements\b'
        - '\bplanStoredRewrites\b'
---

# A SQL target plans the removal of a model or field whose storage a new one reuses

Only a SQL target written outside Prisma is affected. Make each change below; the PostgreSQL and SQLite targets show each one.

- **`StatementPlanningTarget.dropColumnCalls(column)`** is new and required. Return the calls that drop the column together with the checks, indexes and policies that name it.
- **`StatementPlanningTarget.columnDependents(column)`** is new and required. Return `{ objects, complete }`, where each object is a `ColumnDependent`, `{ object, table, lostByDrop? }`, and `object` names it to a user, such as `view "user_names"`:
  - An object the drop removes with the column, such as a policy, has its `table`. The plan refuses before it asks anything when that table is one the contract does not manage, since nothing would create the object again.
  - An object that would block the drop and that the drop does not remove, such as a foreign key into the column, a view or a trigger, has `table: undefined`. The plan always refuses for it, since the drop would fail.
  - An object the drop removes and that nothing creates again whatever the table's control policy, such as a trigger that SQLite's table rebuild drops, has its `table` and `lostByDrop: true`. The plan always refuses for it.
  - `complete` is `false` when the working schema may not show every object that uses the column. The plan options' `origin` is `null` exactly when the schema was read from a database, so return `complete: options.origin === null` when your introspection reads these objects.
  - Return `{ objects: [], complete: true }` only when the drop removes no other object, no object would block it, and the working schema shows every object that uses the column.
- **`StoredRewriteCalls.reusedTableCall(reused)`** is new and required. Return a call that deletes every row of the table.
- **`CallWithCompanions`** is renamed `StatementPlanningCall`, and its `companions` is optional.
- **`PlannedStoredRewrites.variantRows`** is renamed `rowDeletions`. Read `rowDeletions` where you read `variantRows`.
- **`planStoredRewrites`** requires a `storageRenames` input.
