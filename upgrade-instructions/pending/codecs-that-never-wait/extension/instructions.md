---
changes:
  - id: sql-codec-that-never-waits
    summary: Optional. A SQL codec that never waits can extend `SyncCodecImpl`, so that a query reads and writes its values without a promise.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\bextends\\s+CodecImpl\\b"
        - "\\bextends\\s+Sql(?:Char|Float|Int|Raw|Text|Varchar)Codec\\b"
---

## `sql-codec-that-never-waits` (optional)

You can skip this step: a codec that extends `CodecImpl` keeps working as it is. The step makes queries on the codec's columns cheaper, most of all queries that return many rows.

For a codec that extends `CodecImpl`, the SQL runtime awaits `fromWire` for each value it reads and `toWire` for each value it writes. A codec that only calculates, such as one that parses text, can extend `SyncCodecImpl` instead, and its values then cost no promise, except inside a list.

Change a class that extends `CodecImpl` when both of these are true:

- It is a codec for a SQL database. MongoDB codecs have no `SyncCodecImpl`.
- Neither its `fromWire` nor its `toWire` has to wait, for example for a key or a file. Returning `Promise.resolve(value)` is not waiting. Awaiting a function or another codec that has no synchronous form is.

In each such class:

1. Extend `SyncCodecImpl`, from `@prisma/orm-family-sql/relational-core/ast`, instead of `CodecImpl`. The type parameters and the constructor stay the same. If your package does not list `@prisma/orm-family-sql` yet, add it the way it lists `@prisma/orm-framework`.
2. Rename `toWire` to `toWireSync` and `fromWire` to `fromWireSync`. Make them return the value itself: remove `async` and `await`, change a return type `Promise<X>` to `X`, and change `Promise.resolve(value)` to `value`. Do not keep methods named `toWire` and `fromWire`, because `SyncCodecImpl` derives them.
3. The third type parameter is what `toWire` writes. If `fromWire` accepted other types too, pass what it accepted as a fifth type parameter. A codec that writes a string, reads a string or an object, and gives the application a `Point` extends `SyncCodecImpl<Id, Traits, string, Point, string | object>`.
4. Inside these two methods, change calls of `this.toWire(…)` and `this.fromWire(…)` to the synchronous names. Callers elsewhere need no change: `toWire` and `fromWire` still exist and still return promises.

A whole codec, before and after:

```ts
// Before
import { CodecImpl, type DataTypeValue } from '@prisma/orm-framework/components/codec';
import type { SqlCodecCallContext } from '@prisma/orm-family-sql/relational-core/ast';

export class LabelCodec extends CodecImpl<'app/label@1', readonly ['equality'], string, string> {
  async toWire(value: string, _ctx: SqlCodecCallContext): Promise<string> { return value; }
  async fromWire(wire: string, _ctx: SqlCodecCallContext): Promise<string> { return wire; }
  toDataTypeValue(value: string): DataTypeValue { return this.dataTypeValueOf(value); }
  fromDataTypeValue(value: DataTypeValue<string>): string { return value.value; }
}

// After
import type { DataTypeValue } from '@prisma/orm-framework/components/codec';
import { type SqlCodecCallContext, SyncCodecImpl } from '@prisma/orm-family-sql/relational-core/ast';

export class LabelCodec extends SyncCodecImpl<'app/label@1', readonly ['equality'], string, string> {
  toWireSync(value: string, _ctx: SqlCodecCallContext): string { return value; }
  fromWireSync(wire: string, _ctx: SqlCodecCallContext): string { return wire; }
  toDataTypeValue(value: string): DataTypeValue { return this.dataTypeValueOf(value); }
  fromDataTypeValue(value: DataTypeValue<string>): string { return value.value; }
}
```

A subclass that overrides `toWire` or `fromWire` keeps working, whether it extends one of your codecs or one of ours, and the runtime awaits its override. To make it cheaper too, rename the override and its call of `super` in the same way. Do so only when the class it extends has `fromWireSync` and `toWireSync`, as every SQL codec of ours does, and the override waits for nothing but `super`:

```ts
// Before. `SqlTextCodec` comes from '@prisma/orm-family-sql/relational-core/ast'.
class TrimmedText extends SqlTextCodec {
  override async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<string> {
    return (await super.fromWire(wire, ctx)).trim();
  }
}

// After
class TrimmedText extends SqlTextCodec {
  override fromWireSync(wire: string, ctx: SqlCodecCallContext): string {
    return super.fromWireSync(wire, ctx).trim();
  }
}
```

Then run the type check and your codecs' tests.
