---
changes:
  - id: sql-target-plans-reused-storage
    summary: |
      A SQL target that implements the family's statement planning now plans the removal of a model or field whose storage a new one reuses. `StatementPlanningTarget` has a new required method, `dropColumnCalls(column)`, which returns the calls that drop a column together with the checks, indexes and policies that name it. A second new required method, `columnDependents(column)`, returns the objects that drop removes with the column, each with its table, and whether the working schema shows all of them; the plan refuses before it asks anything when one is on a table the contract does not manage. Also return each object that would block the drop and that the drop does not remove, such as a foreign key into the column, a view or a trigger, with `table: undefined`: the plan refuses before asking for those too, since the drop would fail. Return `complete: false` when the working schema may not show every object that uses the column: the plan options' `origin` is `null` exactly when the schema was read from a database. Return `{ objects: [], complete: true }` only when the drop removes no other object, no object would block it, and the working schema shows every object that uses the column. `StoredRewriteCalls` has a new required method, `reusedTableCall(reused)`, which returns a call that deletes every row of a table. `CallWithCompanions` is renamed `StatementPlanningCall`, and its `companions` is optional. `PlannedStoredRewrites.variantRows` is renamed `rowDeletions`, and `planStoredRewrites` requires a `storageRenames` input. A target built into Prisma needs no change.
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

Only a SQL target written outside Prisma is affected. Implement `dropColumnCalls`, `columnDependents` and `reusedTableCall` as the PostgreSQL target does (SQLite's `columnDependents` does not yet read views or triggers), rename `CallWithCompanions` to `StatementPlanningCall`, and read `rowDeletions` where you read `variantRows`.
