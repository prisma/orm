---
changes:
  - id: mongo-hashed-index-on-list
    summary: |
      `prisma contract emit` and `defineContract` refuse a hashed MongoDB index on a list, or on a field inside one: `PSL_INVALID_INDEX` in a Prisma schema, `CONTRACT.INDEX_INVALID` with `reason: 'hashed-list'` in TypeScript. MongoDB refuses every document that holds a list there, an empty one too. Use an ordinary index.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '@@index\([^\n]*type:\s*"hashed"'
        - '\bindex\(\s*\{[^}]*:\s*[''"]hashed[''"]'
  - id: mongo-index-options-never-created
    summary: |
      `prisma contract emit` and `defineContract` refuse three more MongoDB indexes that the server never creates: a unique hashed index, `expireAfterSeconds` on several fields, and `sparse: true` beside a filter. The index of a variant always has a filter. In a Prisma schema the code is `PSL_INVALID_INDEX`; in TypeScript it is `CONTRACT.INDEX_INVALID` with `reason` `unique-hashed`, `ttl-several-fields` or `sparse-with-filter`.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '@@unique\([^\n]*type:\s*"hashed"'
        - '@@(?:index|unique)\(\[[^\]\n]*,[^\]\n]*\][^\n]*expireAfterSeconds:'
        - '@@(?:index|unique)\([^\n]*sparse:\s*true'
        - '\bindex\(\s*\{[^}]*\}\s*,\s*\{[\s\S]*?\b(?:sparse:\s*true|expireAfterSeconds:)'
        - '\bindex\(\s*\{[^}]*[''"]hashed[''"][^}]*\}\s*,\s*\{[^}]*\bunique:\s*true'
  - id: prisma6-mongo-composite-index-path
    summary: |
      `prisma6Schema()` reads an index on a field inside a composite type, such as `@@index([address.city])`. The error code `PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED` is gone.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED'
---

## `mongo-hashed-index-on-list`

This applies only to a hashed index on a list, such as `tags String[]` with `@@index([tags], type: "hashed")`. Emit the contract: each one is reported. Every create that stored a list there failed, an empty list too. Remove `type: "hashed"`, or write `1` for `'hashed'` in TypeScript. An ordinary index covers each element of the list. Then emit the contract again and migrate the database.

## `mongo-index-options-never-created`

Emit the contract: each such index is reported. A migration that creates one always failed, so no database has it.

- **A unique hashed index:** remove `type: "hashed"`.
- **`expireAfterSeconds` on several fields:** keep it on an index on the date field alone, and put the other fields in an index of their own.
- **`sparse: true` beside a filter, or on a variant:** remove `sparse`. To leave out documents without the field, say so in the filter, with the field's stored name: `{"nickname": {"$exists": true}}`.

If a folder in the migrations directory creates such an index, delete it and those of any later migrations, which no database has applied either. Then emit the contract again and plan again with `prisma migration plan`.

## `prisma6-mongo-composite-index-path`

This applies only to a project whose contract source is `prisma6Schema()`.

- If you removed an index on a field inside a composite type from the schema to make `prisma contract emit` pass, put it back exactly as it was, so that the schema describes the index the database has.
- Remove code that matches `PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED`; it is no longer reported.

Then run `prisma contract emit` and `prisma db sign`.
