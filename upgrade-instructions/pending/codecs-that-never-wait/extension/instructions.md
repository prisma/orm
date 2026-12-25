---
changes:
  - id: sql-codec-that-never-waits
    summary: Optional. A SQL codec that never waits can extend `SyncCodecImpl`, so that a query reads and writes its values without a promise.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\bextends\\s+CodecImpl\\b"
        - "\\bextends\\s+Sql(?:Char|Float|Int|Raw|Text|Varchar)Codec\\b"
        - "\\bextends\\s+Pg(?:IntervalString|TimestampDate|TimestamptzDate)Codec\\b"
  - id: sql-codec-method-away-from-its-codec
    summary: A `fromWire` or `toWire` of a Prisma SQL codec that is taken off its codec, or borrowed for another one, no longer converts as before. Call it on the codec it belongs to.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\{[^{}]*\\b(?:fromWire|toWire)\\b[^{}]*\\}\\s*=(?![=>])"
        - "\\b(?:fromWire|toWire)\\s*\\.\\s*(?:call|apply|bind)\\b"
        - "[=:(,]\\s*[\\w$.]+\\.(?:fromWire|toWire)\\b(?!\\s*[(.=])"
---

## `sql-codec-that-never-waits` (optional)

You can skip this step: a codec that extends `CodecImpl` keeps working as it is, and your package keeps working with the earlier releases it accepts now. The step makes queries on the codec's columns cheaper, most of all queries that return many rows.

For a codec that extends `CodecImpl`, the SQL runtime awaits `fromWire` for each value it reads and `toWire` for each value it writes. A codec that only calculates, such as one that parses text, can extend `SyncCodecImpl` instead, and its values then cost no promise, except inside a list.

Change a class that extends `CodecImpl` when both of these are true:

- It is a codec for a SQL database. MongoDB codecs have no `SyncCodecImpl`.
- Neither its `fromWire` nor its `toWire` has to wait, for example for a key or a file. Returning `Promise.resolve(value)` is not waiting. Awaiting a function or another codec that has no synchronous form is.

In each such class:

1. Extend `SyncCodecImpl`, from `@prisma/orm-family-sql/relational-core/ast`, instead of `CodecImpl`, and update comments that name it. The type parameters and the constructor stay the same, except as step 4 says. If your package does not list `@prisma/orm-family-sql` yet, add it the way it lists `@prisma/orm-framework`.
2. Raise the ranges. `SyncCodecImpl` does not exist before the release you are upgrading to, so a package that imports it fails to load in an application on an earlier one. Start your peer ranges on the `@prisma/orm-*` packages at the release you are upgrading to, also where they are carets that already accept it, and number your own package from that release, as [number your package and declare ranges](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/upgrade-extension.md#from-release-80-number-your-package-and-declare-ranges) describes.
3. Rename `toWire` to `toWireSync` and `fromWire` to `fromWireSync`. Make them return the value itself: remove `async` and `await`, change a return type `Promise<X>` to `X`, and change `Promise.resolve(value)` to `value`. Do not keep methods named `toWire` and `fromWire`, because `SyncCodecImpl` derives them.
4. Set the third type parameter to exactly what `toWire` returned, and, if `fromWire` accepted more than that, pass everything it accepted as a fifth type parameter. Then the types of `toWire` and `fromWire` stay as they were. A codec that writes a string, reads a string or an object, and gives the application a `Point` extends `SyncCodecImpl<Id, Traits, string, Point, string | object>`.
5. Inside these two methods, change calls of `this.toWire(…)` and `this.fromWire(…)` to the synchronous names. Callers elsewhere need no change: `toWire` and `fromWire` still exist and still return promises.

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

## `sql-codec-method-away-from-its-codec`

`fromWire` and `toWire` of the SQL codecs that Prisma ships now call `fromWireSync` and `toWireSync` on the object they are called on, so they work only as methods of their own codec. The same holds for each codec of yours that you change to `SyncCodecImpl`. Two uses that worked before no longer do:

- **Taken off as a function**, as in `const { fromWire } = textCodec`. The call fails, and a query reports `RUNTIME.DECODE_FAILED` or `RUNTIME.ENCODE_FAILED`.
- **Borrowed for another codec**, as in `intCodec.fromWire.call(this, wire, ctx)`, or by assigning the method to another codec. The call runs the `fromWireSync` of the codec that borrows, without an error, so the value can be wrong. If that codec has no `fromWireSync`, the call fails.

In both cases, call the method on the codec that it belongs to:

```ts
// Before
return intCodec.fromWire.call(this, wire, ctx);

// After
return intCodec.fromWire(wire, ctx);
```

`super.fromWire(wire, ctx)` in a subclass needs no change. Then run your codecs' tests.
