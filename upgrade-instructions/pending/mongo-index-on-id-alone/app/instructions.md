---
changes:
  - id: mongo-index-on-id-alone
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB index whose only key is the field stored as `_id`, ascending or descending, with any options: `PSL_INVALID_INDEX` in a Prisma schema, `CONTRACT.INDEX_INVALID` with `reason: 'document-id'` in TypeScript. That is `@@index([id])`, `@@unique([id])`, `@unique` on the id, and `index({ id: 1 })`. MongoDB has its own index on `_id` and never created another, so `prisma db verify` reported it missing and a migration that created it failed. Remove it. A descending index on the id of a time-series collection is still accepted, because MongoDB has no index of its own there.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?:^|\n)[ \t]*(\w+)[ \t]+\w[^\n}]*@map\("_id"\)[^}]*@@(?:index|unique)\(\[\s*(?:sort\(\s*)?\1\s*(?:,\s*(?:Asc|Desc)\s*\)|\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*\](?![^\n]*type:\s*"hashed")'
        - '@@(?:index|unique)\(\[\s*(?:sort\(\s*)?_id\s*(?:,\s*(?:Asc|Desc)\s*\)|\(\s*sort:\s*(?:Asc|Desc)\s*\))?\s*\](?![^\n]*type:\s*"hashed")'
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
- A migration that creates this index can't have been applied. If one in the migrations directory does, replace it, together with the migrations that start at the contract it ends at, directly or through others (`prisma migration list` shows them). A migration on another branch stays, even if its folder is newer.
  1. Check that no database has applied any of them: run `prisma migration status --db <url>` against each database. If you can't reach one, or are unsure, delete nothing and ask the user.
  2. Copy the steps written by hand in each `migration.ts`, such as a `dataTransform`.
  3. Delete these folders, plan again with `prisma migration plan`, and put the steps into the new migration.
