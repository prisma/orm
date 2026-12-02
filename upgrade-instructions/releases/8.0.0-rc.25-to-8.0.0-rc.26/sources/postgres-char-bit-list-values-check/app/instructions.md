---
changes:
  - id: postgres-char-bit-list-values-check
    summary: |
      On PostgreSQL, 8.0.0-rc.25 cut each element of a `char(n)[]` value it wrote to its first character, because its parameter cast named the type without its length. For the same reason, a write of a `bit(n)[]` value failed with an error and stored nothing. This release casts to `bpchar` and `varbit`, which keep the length. `char(n)[]` values written with 8.0.0-rc.25 stay cut. Find each `char(n)[]` column, report it to the user, and give them a query to find the rows written with values cut to one character.
---

# `char(n)[]` values written with 8.0.0-rc.25

## `postgres-char-bit-list-values-check`

On PostgreSQL, 8.0.0-rc.25 cast each element of a list it wrote to `character` or `bit` without the column's length. PostgreSQL reads those names as length 1. Each element of a `char(n)[]` value was cut to its first character, and the column padded it with spaces. A `bit(n)[]` value was refused instead: the write failed with `bit string length 1 does not match type bit(n)`, so no cut value was stored. This release casts to `bpchar` and `varbit`, which keep the length, so both writes now work. `char(n)[]` values already written stay as they were stored.

Find each `char(n)[]` column, with `n` greater than 1, in the emitted `contract.json`. For each, report it to the user, say that rows written with 8.0.0-rc.25 may hold cut values, and give a query that finds them. A cut element reads back as one character followed by spaces:

```sql
SELECT * FROM "public"."product"
WHERE EXISTS (SELECT 1 FROM unnest("codes") AS code WHERE length(code) = 1);
```

Do not change the data yourself: only the user knows what the cut values were. A `bit(n)[]` column needs no check.
