---
changes:
  - id: postgres-postcheck-create-index-ordering
    summary: |
      On PostgreSQL, the check that runs after `createIndex` also checks the sort direction and the nulls placement of each column of the index. An `ops.json` written before this change keeps its old check, which compares only the names of the columns, so the runner can find it already true for an index of the same name and columns with another ordering, and then skip the operation. Run `migration.ts` again for each migration that is not applied yet.
    detection:
      glob: "**/ops.json"
      matches:
        - '"description": "create index \\"(?:[^"\\]|\\.)*?\\"",(?:(?!"postcheck")[\s\S])*?"postcheck": \[\s*\{\s*"description": "verify index \\"(?:[^"\\]|\\.)*?\\" exists on \\"(?:[^"\\]|\\.)*?\\" with the planned definition",\s*"sql": "(?!(?:[^"\\]|\\.)*indoption)(?:[^"\\]|\\.)*key_attribute'
---

# The PostgreSQL check after `createIndex` checks column ordering

The runner runs an operation's postchecks before the operation. When they all hold, it records the operation as already applied and skips it. The check after `createIndex` compared the names of the index columns in order. An index with an expression element has no column check and is unchanged. For an index on plain columns, the check now also compares each column's sort direction and nulls placement with what the database stores, so an index of the same name and columns but another ordering no longer counts as the planned index. A column that states no nulls placement is compared with the default for its direction: nulls last for ascending, nulls first for descending.

## `postgres-postcheck-create-index-ordering`

A matched `ops.json` needs action only when its migration is not applied yet. Write its `ops.json` again before you apply it: run its `migration.ts` (`node migration.ts`), which keeps every operation it holds, including ones written by hand. An applied migration needs nothing; its operations do not run again.
