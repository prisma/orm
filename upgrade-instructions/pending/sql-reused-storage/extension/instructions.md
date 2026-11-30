---
changes:
  - id: sql-target-plans-reused-storage
    summary: |
      A SQL target that implements the family's statement planning now plans the removal of a model or field whose storage a new one reuses. `StatementPlanningTarget` has a new required method, `dropColumnCalls(column)`, which returns the calls that drop a column together with the checks, indexes and policies that name it. An optional method, `dropColumnRefusal(column)`, returns why the target cannot drop the column, for example a policy the drop would remove and the plan would not create again; the plan then refuses before it asks anything. `StoredRewriteCalls` has a new required method, `reusedTableCall(reused)`, which returns a call that deletes every row of a table. `CallWithCompanions` is renamed `StatementPlanningCall`, and its `companions` is optional. `PlannedStoredRewrites.variantRows` is renamed `rowDeletions`, and `planStoredRewrites` requires a `storageRenames` input. A target built into Prisma needs no change.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bCallWithCompanions\b'
        - '\bStatementPlanningTarget\b'
        - '\bStoredRewriteCalls\b'
        - '\bvariantRows\b'
---

# A SQL target plans the removal of a model or field whose storage a new one reuses

Only a SQL target written outside Prisma is affected. Implement `dropColumnCalls` and `reusedTableCall` as the PostgreSQL and SQLite targets do, and `dropColumnRefusal` when your target drops first an object the plan may not create again, rename `CallWithCompanions` to `StatementPlanningCall`, and read `rowDeletions` where you read `variantRows`.
