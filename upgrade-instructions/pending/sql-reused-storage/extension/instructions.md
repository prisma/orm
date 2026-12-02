---
changes:
  - id: sql-target-plans-reused-storage
    summary: |
      A SQL target that implements the family's statement planning now plans the removal of a model or field whose storage a new one reuses. `StatementPlanningTarget` gains the required methods `dropColumnCalls` and `columnDependents` and the required property `foreignKeyChecksOffByHand`, and `StoredRewriteCalls` gains the required method `reusedTableCall`. `CallWithCompanions` is renamed `StatementPlanningCall`, `PlannedStoredRewrites.variantRows` is renamed `rowDeletions`, and `planStoredRewrites` requires a `storageRenames` input. A target built into Prisma needs no change.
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
- **`StatementPlanningTarget.columnDependents(column)`** is new and required. Return `{ objects, complete }`, where each object is a `ColumnDependent` that says what the drop does to it in `effect`, and whose `object` names it to a user, such as `view "user_names"`:
  - `{ object, effect: 'dropped', table }`: the drop removes the object with the column, such as a policy. The plan refuses before it asks anything when `table` is one the contract does not manage, since nothing would create the object again.
  - `{ object, effect: 'lost', table }`: the drop removes the object and nothing creates it again whatever the table's control policy, such as a trigger that SQLite's table rebuild drops. `table` is the table the object belongs to, which the refusal names. The plan always refuses for it.
  - `{ object, effect: 'blocking', reason? }`: the drop fails while the object exists, and it does not remove it, such as a foreign key into the column, a view or a trigger. The plan always refuses for it.
  - `{ object, effect: 'broken', reason? }`: the drop succeeds and leaves the object not working, such as another table's trigger that SQLite does not check when it drops a column in place. The plan always refuses for it.
  - `reason` replaces "uses it" after the object's name in the refusal when "uses it" does not say how the object is involved, such as `names table "users", which SQLite rebuilds to drop the column`, or `fires on updates of it` for a trigger whose `UPDATE OF` list names the column.
  - `complete` is `false` when the working schema may not show every object that uses the column. The plan options' `origin` is `null` exactly when the schema was read from a database, so return `complete: options.origin === null` when your introspection reads these objects.
  - Return `{ objects: [], complete: true }` only when the drop removes no other object, no object would block it, and the working schema shows every object that uses the column.
- **`StatementPlanningTarget.foreignKeyChecksOffByHand`** is new and required. When a column a foreign key refers to is reused, the plan refuses to drop it and tells the user how to give it new values by hand. Your target chooses the route it gives users. When that route is to turn foreign key checks off, return a `ForeignKeyChecksOffByHand`: the statement that turns them off (`off`), the one that turns them on again (`on`), the one that lists every row that refers to no row (`check`, or `undefined` if there is none), and whole sentences a user needs to run them, each ending with a full stop (`caveat`, or `undefined`). The plan writes the sentences around these statements. When the route you give users is to drop each such foreign key and add it again, set it to `undefined`; the plan then says to do that. The SQLite target returns `PRAGMA foreign_keys = OFF`, `PRAGMA foreign_keys = ON` and `PRAGMA foreign_key_check`; the PostgreSQL target returns `undefined`.
- **`StoredRewriteCalls.reusedTableCall(reused)`** is new and required. Return a call that deletes every row of the table. `planStoredRewrites` returns these calls in the new `reusedTableCalls`, apart from `calls`, so add them to the plan yourself: after the statements' calls and before the diff's structural calls, so the new model starts with no rows. On a database that checks foreign keys during the migration, put before them the drops of the foreign keys into the table that the change removes, so the delete neither fails on them nor cascades through them; the PostgreSQL target does this.
- **`CallWithCompanions`** is renamed `StatementPlanningCall`, and its `companions` is optional.
- **`PlannedStoredRewrites.variantRows`** is renamed `rowDeletions`. Read `rowDeletions` where you read `variantRows`.
- **`planStoredRewrites`** requires a `storageRenames` input. Pass the `storageRenames` that `planStatements` returns (`storageRenames: statements.value.storageRenames`); it is `undefined` only for a plan with no origin contract. With `undefined` the planner finds no reused table, so it deletes no rows and the old rows read as the new model's.
