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

Find each migration whose `ops.json` creates a collection with both a `timeseries` option and a `validator`. No database can have applied it, because MongoDB refuses that create.

1. Run `prisma contract emit`. The emitted contract no longer gives the time-series collection a validator, so its storage hash changes.
2. Delete the directory of each such migration, and of every migration planned after it.
3. Run `prisma migration plan` again. The new migration creates the time-series collection without a validator.
