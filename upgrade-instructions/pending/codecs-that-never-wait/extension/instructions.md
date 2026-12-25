---
changes:
  - id: sql-codec-that-never-waits
    summary: Optional. A SQL codec that never waits can extend `SyncCodecImpl`, so that the runtime reads and writes its values without a promise.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\bextends\\s+CodecImpl\\b"
---

## Optional: read and write values without a promise

This step makes queries cheaper. Skip it if you like: a codec that extends `CodecImpl` keeps working as it is.

The SQL runtime awaits `fromWire` for every value it reads and `toWire` for every value it writes. A codec that only calculates, such as one that parses text, can now extend `SyncCodecImpl` from `@prisma/orm-family-sql/relational-core/ast`. The runtime then calls its methods directly.

Change a codec class when all of this is true:

- It is for a SQL database. MongoDB codecs have no such class.
- Neither `fromWire` nor `toWire` waits for anything. A method that contains `await` or returns another function's promise, for example to fetch a key, has to stay as it is, and so does its class.

In each such class:

1. Extend `SyncCodecImpl` instead of `CodecImpl`. The type parameters and the constructor stay the same.
2. Rename `async toWire(…)` to `toWireSync(…)` and `async fromWire(…)` to `fromWireSync(…)`. Remove `async`, and change a declared return type `Promise<X>` to `X`. Do not keep the old methods: `SyncCodecImpl` derives them, and the runtime calls a `fromWire` or `toWire` that you write yourself instead of the direct method.
3. In a subclass of a codec you changed, rename its overrides in the same way, and change `super.toWire(…)` to `super.toWireSync(…)`.

Callers of `fromWire` and `toWire` need no change.

```ts
// Before
import { type CodecCallContext, CodecImpl, type DataTypeValue } from '@prisma/orm-framework/components/codec';

export class CitextCodec extends CodecImpl<'pg/citext@1', CitextTraits, string, string> {
  async toWire(value: string, _ctx: CodecCallContext): Promise<string> { return value; }
  async fromWire(wire: string, _ctx: CodecCallContext): Promise<string> { return wire; }
  // toDataTypeValue and fromDataTypeValue
}

// After
import type { CodecCallContext, DataTypeValue } from '@prisma/orm-framework/components/codec';
import { SyncCodecImpl } from '@prisma/orm-family-sql/relational-core/ast';

export class CitextCodec extends SyncCodecImpl<'pg/citext@1', CitextTraits, string, string> {
  toWireSync(value: string, _ctx: CodecCallContext): string { return value; }
  fromWireSync(wire: string, _ctx: CodecCallContext): string { return wire; }
  // toDataTypeValue and fromDataTypeValue
}
```
