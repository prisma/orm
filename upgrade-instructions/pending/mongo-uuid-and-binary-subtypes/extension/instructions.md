---
changes:
  - id: mongo-bytes-reads-plain-bytes-only
    summary: |
      On MongoDB, the codec `mongo/binary@1` (`Bytes`, `Binary`) refuses to read binary data of any subtype but 0, with `RUNTIME.DECODE_FAILED`, and refuses a bare `Uint8Array` or `Buffer`, whose subtype is unknown. UUIDs, binary data of subtype 4, have the new codec `mongo/uuid@1` (`Uuid`), which reads and writes text.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - 'mongo/binary@1'
        - '\bmongoBinary(?:Codec)?\b'
        - '\btype\.(?:Bytes|Binary)\('
  - id: mongo-raw-results-hold-binary
    summary: |
      Prisma opens a MongoDB database with `promoteBuffers: false`, whatever the client passed in or the connection URL says. A codec's `fromWire`, rows of `db.raw`, and rows of `db.query` after a stage such as `group` or `lookup`, get the driver's `Binary`, never a `Buffer`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bpromoteBuffers\b'
        - '\bBuffer\.isBuffer\('
        - '\bfromWire\b[^\n]*\bBuffer\b'
---

## `mongo-bytes-reads-plain-bytes-only`

This applies to an extension that declares MongoDB fields with `mongo/binary@1`, or stores binary data that such a field reads.

- If the field holds only UUIDs of subtype 4, use `mongo/uuid@1`: `type.Uuid()` in a contract. Its value is lower-case text with hyphens. First count what each database holds, with the script of the instructions for applications under the same id: a document that still holds plain bytes makes the read of a `Uuid` field fail. Those instructions also say how to rewrite plain bytes, and to use `mongo/bson@1` where that isn't possible.
- If it holds another subtype, use `mongo/bson@1`, which reads the driver's `Binary` with its subtype, or a codec of your own over a data type with `bsonTypes: ['binData']`.
- If it holds plain bytes, write them with subtype 0. Nothing else changes.
- Code that calls the codec's `fromWire` itself, such as a test, passes a `Binary`: `new Binary(bytes)`.

## `mongo-raw-results-hold-binary`

In a codec over `binData`, read a `Binary` in `fromWire`: its bytes are `wire.value()`, its subtype `wire.sub_type`. A branch for a `Buffer` or `Uint8Array` is no longer reached for values Prisma reads.
