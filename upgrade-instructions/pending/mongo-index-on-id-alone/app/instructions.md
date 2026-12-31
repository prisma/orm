---
changes:
  - id: mongo-index-on-id-alone
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB index whose only key is the field stored as `_id`, ascending or descending, with any options: `PSL_INVALID_INDEX` in a Prisma 8 schema, `PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS` in a Prisma 6 schema, `CONTRACT.INDEX_INVALID` with `reason: 'document-id'` in TypeScript. That is `@@index([id])`, `@@unique([id])`, `@unique` on the id, and `index({ id: 1 })`. MongoDB has its own index on `_id` and never created another, so `prisma db verify` reported it missing and a migration that created it failed. Remove it. A descending index on the id of a time-series collection is still accepted, because MongoDB has no index of its own there.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?:^|\n)[ \t]*(\w+)[ \t]+\w[^\n}]*@map\("_id"\)[^}]*@@(?:index|unique)\((?:\[\s*(?:sort\(\s*)?\1\s*(?:,\s*(?:Asc|Desc)\s*\)|\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*\]|\s*\1\s*(?:\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*[,)])(?![^\n]*type:\s*"hashed")'
        - '@@(?:index|unique)\((?:\[\s*(?:sort\(\s*)?_id\s*(?:,\s*(?:Asc|Desc)\s*\)|\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*\]|\s*_id\s*(?:\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*[,)])(?![^\n]*type:\s*"hashed")'
        - '(?:^|\n)[ \t]*(?:_id[ \t]|(?=[^\n]*@map\("_id"\)))[^\n]*@unique\b'
        - '\b(\w+)[''"]?\s*:\s*field\.(?:(?!\bfield\.)[\s\S])*?\bfield:\s*[''"]_id[''"][\s\S]*?\bindex\(\s*\{\s*[''"]?\1[''"]?\s*:\s*-?1\s*,?\s*\}'
        - '\bindex\(\s*\{\s*[''"]?_id[''"]?\s*:\s*-?1\s*,?\s*\}'
---

## `mongo-index-on-id-alone`

This applies only to a MongoDB contract. Emit the contract: each such index is reported. Remove it, and nothing else changes, because MongoDB already finds documents by `_id` with its own index:

```prisma
// Before
model User {
  id    ObjectId @id @unique @map("_id")
  email String

  @@index([id])
}

// After
model User {
  id    ObjectId @id @map("_id")
  email String
}
```

In TypeScript, remove `index({ id: 1 })` from the model's `indexes`.

- Keep a hashed index on the id (`type: "hashed"`), and an index that has the id beside other fields, such as `@@index([id, email])`. Both are real indexes and are still accepted. So is a descending index on the id of a time-series collection, `index({ _id: -1 })`, because MongoDB has no index of its own there.
- Emit the contract again.
- No database can have applied a migration that creates this index. An apply stops there, after the operations before it. If a migration in the migrations directory creates one, replace it, together with those that build on it: `prisma migration list` shows the contract each starts and ends at. A migration on another branch stays, even if its folder is newer.
  1. Remove the index and emit the contract, as above.
  2. For each database, run `prisma migration status --db <url>`. It marks the contract the database is at with `@db`. If one of these migrations ends at that contract, if you can't reach a database, or if you are unsure, delete nothing and ask the user. Don't run the `migration plan` that `status` suggests here: it would build on the migration you are replacing.
  3. Note the `from` hash in the `migration.json` of the first one. From each `migration.ts`, copy the steps written by hand, such as a `dataTransform`, with the imports they need. Check that such a step can run twice, because an apply that stopped partway may have run it.
  4. Delete these folders, and plan from that hash: `prisma migration plan --from <hash>`, or `--from @empty` where `from` is `null`.
  5. Put your steps and their imports into the new `migration.ts`, and run it with `node`, which writes `ops.json` again. Without that, `prisma db migrate` leaves your steps out and doesn't say so.
