# ADR 362 — A SQL codec that never waits is used without a promise

## Status

Accepted.

## At a glance

A codec converts a value between the form the database driver exchanges and the form the application holds. Most codecs do that with a plain calculation. Such a codec extends `SyncCodecImpl` and writes the two conversions a query runs, `fromWireSync` for reading and `toWireSync` for writing, as ordinary methods:

```ts
import type { DataTypeValue } from '@internal/framework-components/codec';
import { SyncCodecImpl } from '@internal/sql-relational-core/ast';

class LabelCodec extends SyncCodecImpl<'app/label@1', readonly ['equality'], string, string> {
  fromWireSync(wire: string) { return wire; }
  toWireSync(value: string) { return value; }

  // The other two methods convert values in a contract, which has nothing to do with this decision.
  fromDataTypeValue(value: DataTypeValue<string>) { return value.value; }
  toDataTypeValue(input: string) { return this.dataTypeValueOf(input); }
}
```

`SyncCodecImpl` derives the asynchronous `fromWire` and `toWire` that every codec has. Where the SQL family can use the synchronous methods instead, the value costs no promise. A codec that has to wait when it reads or when it writes, for example for a decryption key, extends `CodecImpl` and writes `async fromWire` and `async toWire`.

## Decision

This changes one part of [ADR 204](ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md), which had the runtime await every codec. The `Codec` interface stays as that record describes it: `fromWire` and `toWire` (named `decode` and `encode` there) return promises on every codec, and any caller may await them.

Below, a codec is **used directly** when the SQL family calls its `fromWireSync` or `toWireSync` and makes no promise.

1. **A codec is used directly when its synchronous method is known to do the same as its asynchronous one.** To read, that means that the codec extends `SyncCodecImpl` and its `fromWire` is still the derived one. To write, the same holds for `toWire`. Every other codec is awaited.
2. **An override is always called.** This class extends one of our codecs and overrides only `fromWire`, because reading has to wait for a key. It is read through the override, and its values are still written directly:

   ```ts
   import { type SqlCodecCallContext, SqlTextCodec } from '@internal/sql-relational-core/ast';

   class SealedText extends SqlTextCodec {
     override async fromWire(wire: string, ctx: SqlCodecCallContext) {
       return unseal(wire, await fetchKey({ signal: ctx.signal }));
     }
   }
   ```

3. **The choice is made for each column and each parameter.** One awaited column does not change how the others in its row are read. Lists are always awaited. A target's list decoder, which another package can supply, takes a list column apart and awaits each element, and a list parameter is written in the same way.
4. **Values used directly come before anything that waits**, in a statement's rows and in its parameters. The rows of an `.include()` are an exception. The ORM client reads those itself, in column order, and awaits each value that needs it before it reads the next, so no promise is left behind there either.
5. **A parameter whose value is itself a promise takes the asynchronous path.** Its codec's `toWire` receives the promise, and the runtime awaits what `toWire` returns. So the value behind the promise is sent when the codec returns what it is given, and when the parameter has no codec. A codec that calculates with its value gets the promise, and can write something wrong: `pg/jsonb@1` writes the text `{}`. TypeScript refuses a promise for a typed column, but plain JavaScript, a value typed `any` and a raw column do not.
6. **A promise in a row that a middleware supplies is awaited** before the row is decoded. Only the columns that the query reads count: a promise in another one neither fails the query nor holds it up, and a missing column is reported without waiting for a promise. A driver never puts one in a row, so its rows are not checked. A middleware's `onRow` hook is there to observe such a row: a promise that it writes into one is not awaited, and stays in the row when the column's codec is used directly or the column has none.

## Why

Reading a row of six columns through asynchronous methods makes at least six promises, although no codec that Prisma ships for a SQL database waits for anything. For a query that returns hundreds of rows, those promises are a large part of what the query costs our own code.

**Why the class alone is not enough.** `SealedText` inherits `fromWireSync`, which returns the sealed text. If the runtime used every codec that extends `SyncCodecImpl` directly, it would skip the user's code without an error. So it also compares the method.

**Why values used directly come first.** Suppose a row has an encrypted column, whose codec waits, followed by an integer column, whose codec doesn't. If the runtime started the decryption and the integer codec then threw, the row would fail at once, and nobody would be left to handle the decryption's promise. If that one failed too, Node would by default end the process because of an unhandled rejection. In the chosen order, the integer codec throws before any promise exists.

**Why a promise given as a value takes the asynchronous path.** Many codecs return the value they are given, so awaiting `toWire` also resolves a promise that a caller forgot to await. The synchronous method would hand the promise itself to the driver, and `pg` would store it in a text column as `{}` without an error. This keeps a mistake that awaiting every codec forgives from becoming wrong data. The promise is awaited only after the direct values are written. If one of those fails first, the statement reports that failure, and the runtime marks the caller's own promises as handled, so that one that rejects later does not end the process.

## Consequences

- A codec that extends `CodecImpl` works unchanged. When it never waits, its author can make it cheaper by extending `SyncCodecImpl` and turning the two methods into synchronous ones.
- When a codec used directly and one that waits would both fail on a statement's row or parameters, the caller gets the error of the codec used directly, and the waiting codec is not called.
- A derived `fromWire` or `toWire` works only as a method of its own codec, because it calls the synchronous method of the object it is called on. When another codec borrows it, that codec's own conversion runs. Call it on the codec that it belongs to.
- When a second copy of the package that holds `SyncCodecImpl` is installed, a codec that extends the class from the other copy is awaited. It works, and costs what it did before.
- The call context, which can name the column being read ([ADR 207](ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)), is built once for each column of a statement's own rows, because how each column is read is now worked out once per statement.
- `test/integration/test/cross-package/sql-codecs-direct.test.ts` checks the codecs of the PostgreSQL, SQLite and MySQL targets and of every extension in the repository. It fails on a codec that is not used directly, unless the test names it with the reason.
- MongoDB's codecs are always awaited.

## Alternatives considered

- **Let `fromWire` return a value or a promise.** Every caller that uses the result as a promise would break, and each one would have to handle both.
- **A flag on the codec, such as `sync: true`.** The flag and the methods can disagree, most easily in a subclass that inherits the flag and overrides a method. Comparing the methods cannot go wrong that way.
- **Call `fromWire` and look whether the result is a promise.** An `async` method always returns one, whether it waited or not.
- **Await the whole row when any column needs it.** One list column or one encrypted column would then make every other column in the row slower.
- **Put the class in the framework.** Only the SQL family uses codecs this way, and the methods take the SQL family's call context.
