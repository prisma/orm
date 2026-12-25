---
changes:
  - id: sql-codec-that-never-waits
    summary: Optional. A SQL codec that never waits can extend `SyncCodecImpl`, so that a query reads and writes its values without a promise.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\bextends\\s+CodecImpl\\b"
---

## `sql-codec-that-never-waits` (optional)

You can skip this step: a codec that extends `CodecImpl` keeps working as it is. The step makes queries on the codec's columns cheaper, most of all queries that return many rows.

For a codec that extends `CodecImpl`, the SQL runtime awaits `fromWire` for each value it reads and `toWire` for each value it writes. A codec that only calculates, such as one that parses text, can extend `SyncCodecImpl` instead, and its values then cost no promise.

Change a class that extends `CodecImpl` when both of these are true:

- It is a codec for a SQL database. MongoDB has no such class.
- Neither its `fromWire` nor its `toWire` has to wait, for example for a key or a file. Returning `Promise.resolve(value)` is not waiting.

In each such class:

1. Extend `SyncCodecImpl`, from `@prisma/orm-family-sql/relational-core/ast`, instead of `CodecImpl`. The type parameters and the constructor stay the same. If your package does not list `@prisma/orm-family-sql` yet, add it the way it lists `@prisma/orm-framework`.
2. Rename `toWire` to `toWireSync` and `fromWire` to `fromWireSync`. Make them return the value itself: remove `async`, change a return type `Promise<X>` to `X`, and change `Promise.resolve(value)` to `value`. Do not keep methods named `toWire` and `fromWire`, because `SyncCodecImpl` derives them.
3. If `fromWire` accepted more than the class's third type parameter, which is what `toWire` writes, pass the type it accepted as a fifth type parameter: `SyncCodecImpl<Id, Traits, string, Point, string | object>`.
4. Inside these two methods, change calls of `this.toWire(…)` and `this.fromWire(…)` to the synchronous names. Callers elsewhere need no change: `toWire` and `fromWire` still exist and still return promises.

A subclass that overrides `toWire` or `fromWire` keeps working, whether it extends one of your codecs or one of ours, and the runtime awaits its override. To make it cheaper too, and only if the override does nothing that waits apart from calling `super`, rename the override and its call of `super` in the same way:

```ts
// Before
class TrimmedText extends SqlTextCodec {
  override async fromWire(wire: string, ctx: CodecCallContext): Promise<string> {
    return (await super.fromWire(wire, ctx)).trim();
  }
}

// After
class TrimmedText extends SqlTextCodec {
  override fromWireSync(wire: string, ctx: CodecCallContext): string {
    return super.fromWireSync(wire, ctx).trim();
  }
}
```

A whole codec, before and after:

```ts
// Before
import { type CodecCallContext, CodecImpl, type DataTypeValue } from '@prisma/orm-framework/components/codec';

export class LabelCodec extends CodecImpl<'app/label@1', readonly ['equality'], string, string> {
  async toWire(value: string, _ctx: CodecCallContext): Promise<string> { return value; }
  async fromWire(wire: string, _ctx: CodecCallContext): Promise<string> { return wire; }
  toDataTypeValue(value: string): DataTypeValue { return this.dataTypeValueOf(value); }
  fromDataTypeValue(value: DataTypeValue<string>): string { return value.value; }
}

// After
import type { CodecCallContext, DataTypeValue } from '@prisma/orm-framework/components/codec';
import { SyncCodecImpl } from '@prisma/orm-family-sql/relational-core/ast';

export class LabelCodec extends SyncCodecImpl<'app/label@1', readonly ['equality'], string, string> {
  toWireSync(value: string, _ctx: CodecCallContext): string { return value; }
  fromWireSync(wire: string, _ctx: CodecCallContext): string { return wire; }
  toDataTypeValue(value: string): DataTypeValue { return this.dataTypeValueOf(value); }
  fromDataTypeValue(value: DataTypeValue<string>): string { return value.value; }
}
```

Then run the type check and your codecs' tests.
