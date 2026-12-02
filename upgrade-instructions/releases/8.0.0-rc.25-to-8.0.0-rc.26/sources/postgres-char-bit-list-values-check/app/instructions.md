---
changes:
  - id: postgres-char-bit-list-values-check
    summary: |
      On PostgreSQL, 8.0.0-rc.25 cut each element of a `char(n)[]` or `bit(n)[]` value it wrote to its first character, because its parameter cast named the type without its length. This release casts to `bpchar` and `varbit`, which keep the length. Values written with 8.0.0-rc.25 stay cut. Find each such column, report it to the user, and give them a query to find the rows written with values cut to one character.
---

# `char(n)[]` and `bit(n)[]` values written with 8.0.0-rc.25

## `postgres-char-bit-list-values-check`

On PostgreSQL, 8.0.0-rc.25 cast each element of a list it wrote to `character` or `bit` without the column's length. PostgreSQL reads those names as length 1, so each element of a `char(n)[]` or `bit(n)[]` value was cut to its first character or bit. This release casts to `bpchar` and `varbit`, which keep the length, but values already written stay as they were stored.

Find each `char(n)[]` and `bit(n)[]` column, with `n` greater than 1, in the emitted `contract.json`. For each, report it to the user, say that rows written with 8.0.0-rc.25 may hold cut values, and give a query that finds them. For a `char(n)[]` column, whose cut elements read back as one character followed by spaces:

```sql
SELECT * FROM "public"."product"
WHERE EXISTS (SELECT 1 FROM unnest("codes") AS code WHERE length(code) = 1);
```

Do not change the data yourself: only the user knows what the cut values were.
