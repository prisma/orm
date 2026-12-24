---
changes:
  - id: read-contracts-through-convert-contract-document
    summary: "`readStoredDocument(json, CONTRACT_FORMAT)` returns `formatVersion: 2` for every contract, version 1 files included; read contracts with `convertContractDocument` and one parser"
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCONTRACT_FORMAT(?:_VERSIONS_READ)?\b'
        - '\bNEWEST_CONTRACT_FORMAT_VERSION\b'
        - '\bNewestContractFormatVersion\b'
---

## `read-contracts-through-convert-contract-document`

This applies to a database family built outside Prisma that reads or writes contract files itself. Prisma now reads contract format versions 1 and 2. Prisma writes version 1 unless a contract has content that version 2 added.

**Reading.** `readStoredDocument(json, CONTRACT_FORMAT)` from `@prisma/orm-framework/contract/stored-format` returns the newest version Prisma reads, now 2, for every contract. Code that chooses a parser by that number finds none for 2. Read the contract with `convertContractDocument` and pass the result to one parser:

```ts
// Before
import { CONTRACT_FORMAT, readStoredDocument } from '@prisma/orm-framework/contract/stored-format';

const { formatVersion, document } = readStoredDocument(json, CONTRACT_FORMAT, { path });
return parsers[formatVersion](document);

// After
import { convertContractDocument } from '@prisma/orm-framework/contract/format-version';

return parseContract(convertContractDocument(json, { path }));
```

- If you pass the file's location, move it: it is the third argument of `readStoredDocument` and the second of `convertContractDocument`. Without it, an error no longer names the file.
- The returned document keeps the `formatVersion` of its file, which can now be 1 or 2. If your parser checks that field, make it accept both, or remove the field before you parse.
- Do not choose a parser, or the version you write, from `CONTRACT_FORMAT_VERSIONS_READ`. It lists every version Prisma reads and grows with later releases.

**Writing.** Write `formatVersion: 1` as a literal, unless your family writes content that a later version added for it. `NEWEST_CONTRACT_FORMAT_VERSION` and `NewestContractFormatVersion` are deprecated. They stay 1, so code that uses them still works.
