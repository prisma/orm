---
changes:
  - id: mongo-time-series-migration-plans-again
    summary: |
      On MongoDB, a contract emitted from models now gives a time-series collection no validator, since MongoDB refuses one. A migration that an earlier version planned to create a time-series collection gives it a validator, so it cannot apply: MongoDB answers "'timeseries' is not allowed with 'validator'". Run `prisma contract emit`, delete each such migration that no database has applied, and run `prisma migration plan` again.
    detection:
      glob: "**/ops.json"
      matches:
        - '"timeseries"\s*:'
---

Find each migration whose `ops.json` creates a collection with both a `timeseries` option and a `validator`. No database can have applied all of it, because MongoDB refuses that create. A `db migrate` that ran it may have applied the operations before the create, such as the creation of another collection, and then stopped with `MIGRATION.EXECUTION_FAILED` and MongoDB error 72 (`InvalidOptions`). That does no harm: the database records no migration as applied, and the new migration skips each operation whose work is already done.

1. Run `prisma contract emit`. The emitted contract no longer gives the time-series collection a validator, so its storage hash changes.
2. Delete the directory of each such migration, and of every migration planned after it.
3. Run `prisma migration plan` again. The new migration creates the time-series collection without a validator.
4. Run `prisma db migrate`.

`prisma migration status` and `prisma db migrate` may instead advise `prisma migration plan --from <hash>`, with the hash of the contract the old migration ends at. That does not help: the old migration stays in the chain, so the next `db migrate` runs it again and MongoDB refuses the create again. Delete the old migration and plan again, as above.
