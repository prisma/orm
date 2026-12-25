---
changes:
  - id: sql-codec-method-away-from-its-codec
    summary: A `fromWire` or `toWire` of a Prisma SQL codec that is taken off its codec, or borrowed for another one, no longer converts as before. Call it on the codec it belongs to.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\{[^{}]*\\b(?:fromWire|toWire)\\b[^{}]*\\}\\s*(?::\\s*[\\w$.<>\\[\\], ]+)?=(?![=>])"
        - "\\(\\s*\\{[\\w$\\s,:]*\\b(?:fromWire|toWire)\\b[\\w$\\s,:]*\\}[^()]*\\)\\s*(?:=>|:|\\{)"
        - "\\b(?:fromWire|toWire)\\s*[?!]?\\.\\s*(?:call|apply|bind)\\b"
        - "\\.\\s*(?:fromWire|toWire)\\b(?!\\s*(?:!?\\(|\\?\\.|!?\\.|!?=))"
  - id: sql-codec-that-never-waits
    summary: Optional. A SQL codec that never waits can extend `SyncCodecImpl`, so that a query reads and writes its values without a promise.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - "\\bextends\\s+CodecImpl\\b"
        - "\\bextends\\s+Sql(?:Char|Float|Int|Raw|Text|Varchar)Codec\\b"
        - "\\bextends\\s+Pg(?:IntervalString|TimestampDate|TimestamptzDate)Codec\\b"
---

## `sql-codec-method-away-from-its-codec`

`fromWire` and `toWire` of the SQL codecs that Prisma ships now call `fromWireSync` and `toWireSync` on the object they are called on, so they work only as methods of their own codec. The same holds for each codec of yours that you change to `SyncCodecImpl`. Two uses that worked with many of these codecs no longer do:

- **Taken off as a function**, as in `const { fromWire } = textCodec` or `const read = textCodec.fromWire`. The promise that the call returns rejects, and if a codec made the call for a query, the query reports `RUNTIME.DECODE_FAILED` or `RUNTIME.ENCODE_FAILED`.
- **Borrowed for another codec**, as in `intCodec.fromWire.call(this, wire, ctx)`, or by assigning the method to another codec. The same goes for `intCodec.fromWire.bind(this)`. The call fails if the borrowing codec extends `CodecImpl`, because it then has no `fromWireSync`. If it has one, that one runs without an error, so the value can be wrong.

In both cases, call the method on the codec that it belongs to. `SqlCodecCallContext` comes from `@prisma/orm-family-sql/relational-core/ast`.

```ts
// Before: taken off as a function
const { fromWire } = textCodec;
// After
const fromWire = (wire: string, ctx: SqlCodecCallContext) => textCodec.fromWire(wire, ctx);
```

```ts
// Before: borrowed, in a method of another codec
return intCodec.fromWire.call(this, wire, ctx);
// After
return intCodec.fromWire(wire, ctx);
```

```ts
// Before: borrowed by assigning it
labelCodec.fromWire = textCodec.fromWire;
// After
labelCodec.fromWire = (wire, ctx) => textCodec.fromWire(wire, ctx);
```

These need no change: `super.fromWire(wire, ctx)` in a subclass, a method bound to its own codec (`textCodec.fromWire.bind(textCodec)`), a comparison of two methods, and MongoDB codecs. Then run your codecs' tests.

## `sql-codec-that-never-waits` (optional)

You can skip this change. A codec that extends `CodecImpl` keeps working as it is, apart from the uses in the entry above, and your package keeps working with the earlier releases it accepts now. If you make the change, your package no longer accepts those releases (step 2 below). The change makes queries on the codec's columns cheaper, most of all queries that return many rows.

For a codec that extends `CodecImpl`, the SQL runtime awaits `fromWire` for each value it reads and `toWire` for each value it writes. A codec that only calculates, such as one that parses text, can extend `SyncCodecImpl` instead, and its values then cost no promise, except inside a list.

Change a class that extends `CodecImpl` when both of these are true:

- It is a codec for a SQL database. MongoDB codecs have no `SyncCodecImpl`.
- Neither its `fromWire` nor its `toWire` has to wait, for example for a key or a file. Returning `Promise.resolve(value)` is not waiting. Awaiting a function that has no synchronous form is waiting, and so is awaiting another codec that has none. Leave a codec that waits in only one direction on `CodecImpl`.

In each such class:

1. Extend `SyncCodecImpl`, from `@prisma/orm-family-sql/relational-core/ast`, instead of `CodecImpl`, and update comments that name it. The type parameters and the constructor stay the same, except as step 4 says. If your package does not list `@prisma/orm-family-sql` yet, add it the way it lists `@prisma/orm-framework`.
2. Raise the ranges. `SyncCodecImpl` does not exist before the release you are upgrading to, so a package that imports it fails to load in an application on an earlier one. Start your peer ranges on the `@prisma/orm-*` packages at the release you are upgrading to. Do so even if a range already accepts that release, because it also accepts older ones: if you upgrade to 8.2.0, `^8.1.0` becomes `^8.2.0`. Number your own package from that release, as [number your package and declare ranges](https://github.com/prisma/orm/blob/main/skills/prisma-8/references/upgrade-extension.md#from-release-80-number-your-package-and-declare-ranges) describes.
3. Rename `toWire` to `toWireSync` and `fromWire` to `fromWireSync`. Make them return the value itself: remove `async` and `await`, change a return type `Promise<X>` to `X`, change `Promise.resolve(value)` to `value`, and change `return Promise.reject(error)` to `throw error`. A call of another codec's `fromWire` or `toWire` becomes a call of its `fromWireSync` or `toWireSync`: `(await textCodec.fromWire(wire, ctx)).trim()` becomes `textCodec.fromWireSync(wire, ctx).trim()`. Do this only if that codec has them and neither it nor a class it extends, apart from `SyncCodecImpl`, overrides `fromWire` or `toWire`. Otherwise your codec has to wait, and stays on `CodecImpl`. Do not keep methods named `toWire` and `fromWire`, because `SyncCodecImpl` derives them.
4. The type parameters are, in order: the codec's id, its traits, what `toWire` returns, the application's value, and, optionally, what `fromWire` accepts. Set the third to exactly what `toWire` returned, and, if `fromWire` accepted more than that, pass everything it accepted as a fifth type parameter. Then the types of `toWire` and `fromWire` stay as they were. A codec that writes a string, reads a string or an object, and gives the application a `Point` changes from `CodecImpl<Id, Traits, string | object, Point>` to `SyncCodecImpl<Id, Traits, string, Point, string | object>`.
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

A subclass that overrides `toWire` or `fromWire` keeps working, whether it extends one of your codecs or one of ours, and the runtime awaits its override. To make it cheaper too, rename the override and its call of `super` in the same way. Do so only when all of these are true:

- The class it extends has `fromWireSync` and `toWireSync`, as every SQL codec of ours does.
- Neither that class nor one that it extends overrides `fromWire` or `toWire`. `SyncCodecImpl` itself does not count. Otherwise that override is still the one that is called, and your renamed method may never run.
- The override waits for nothing but `super`.
- You raise the ranges as in step 2. In an earlier release nothing calls `fromWireSync`, so your override would be skipped without an error, and values would be read or written without it.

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
