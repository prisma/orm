---
changes:
  - id: index-opclasses
    summary: |
      An index in a SQL contract can state operator classes for its columns: `{ columns: ['tags'], opclasses: { tags: 'jsonb_path_ops' } }`. The property is optional, so nothing stops compiling, but code that copies an index field by field drops it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bSqlIndexIR\b'
        - '\bIndexInput\b'
        - '\bIndexNode\b'
        - '\bAuthoredIndexInput\b'
        - '\bcomputeIndexContentHash\s*\('
---

## `index-opclasses`

This applies to code that builds one index from another, such as a target's planner or a tool that rewrites contracts. Of Prisma's own contract sources, only the one for a Prisma 7 schema states operator classes today, and only on PostgreSQL.

- **Code that copies an index field by field.** Copy `opclasses` beside `columns`, and pass it to `computeIndexContentHash`. When you rename a column, rename its key too.
- **A target other than PostgreSQL.** Refuse a contract whose index has `opclasses`, so that they are not dropped without a word.
- **A target that reads operator classes from its database.** Pass them to `SqlIndexIR` as `liveOpclasses`, one per column by position. A class the contract states is compared with them. Do not pass them as `opclasses`: that changes the hash `contract infer` recognizes an index by.
