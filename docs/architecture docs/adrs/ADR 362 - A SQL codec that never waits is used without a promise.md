---
type: ADR
title: "A SQL codec that never waits is used without a promise"
description: "A SQL codec that only calculates extends `SyncCodecImpl`, and its values are read and written without a promise. One that has to wait, for example for a key, extends `CodecImpl`. An overridden asynchronous method is always called. The choice is made for each column and parameter. Lists are always awaited, and promises in a middleware's rows come first. MongoDB's codecs are always awaited."
x-belongs-to: "/design/subjects/types-and-values.md"
x-concerns:
  - "/design/subjects/runtime-and-middleware.md"
---

# ADR 362 — A SQL codec that never waits is used without a promise

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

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
4. **Values used directly come before anything that waits**, in a statement's rows and in its parameters. [Why](#why) explains what could go wrong otherwise. There are two exceptions. The ORM client reads the rows of an `.include()` itself, in column order, and awaits each value that needs it before it reads the next, so it never leaves a promise of its own behind. And a promise in a row that a middleware supplies is awaited before any codec runs (rule 6).
5. **A parameter whose value is itself a promise takes the asynchronous path.** Its codec's `toWire` receives the promise, and the runtime awaits what `toWire` returns. So the value behind the promise is sent when the codec returns what it is given, and when the parameter has no codec. A codec that calculates with its value gets the promise, and can write something wrong: `pg/jsonb@1` writes the text `{}`. TypeScript refuses a promise for a typed column, but plain JavaScript, a value typed `any` and a raw column do not.
6. **A promise in a row that a middleware supplies is awaited before the row is decoded.** A middleware can answer a query itself, as a cache does, through its `intercept.onQuery` hook. Nothing stops it from returning a row such as `{ name: loadName() }`, whose value is still a promise.

   The runtime awaits the values of the columns that the query reads, and gives the results to the codecs. When the row lacks one of those columns, the query fails at once, without waiting for any promise. When the runtime reaches a row, it marks the promises in the columns it reads as handled, so that one that rejects after that row has failed does not end the process. Promises in rows that it has not reached are left to the middleware. Promises in other places are treated differently:

   | Where the promise is | What happens to it |
   | --- | --- |
   | In a column that the query does not read | It is ignored. It neither fails the query nor holds it up, and handling its rejection is left to the middleware. |
   | In an element of a list, in the row itself | The codec gets the promise, and the runtime awaits what the codec returns. A codec that calculates with it can fail or return something wrong, as with a parameter (rule 5). PostgreSQL is different: there, any array in place of the text that the database sends for a list makes the query fail. |
   | In a column of an `.include()` row that the middleware supplies as an object. A database returns such rows as JSON text. | As for an element of a list: the codec gets the promise, and the ORM client awaits what the codec returns. A promise in place of a whole list makes the query fail. All this holds for every column of the related model, so here a promise in a column that the query did not select can also fail the query or hold it up. |
   | In a row from the database, written there by a middleware's `onRow` hook | It is not awaited first, because a driver returns no promises and the hook is only there to look at the row. The codec gets it. Outside a list, the runtime awaits what the codec returns only if the codec is one that waits. So the caller can find the promise in the row when the codec is used directly, or when the column has none. |

## Why

Reading a row of six columns through asynchronous methods makes at least six promises, although no codec that Prisma ships for a SQL database waits for anything. For a query that returns hundreds of rows, those promises are a large part of what the query costs our own code.

**Why the class alone is not enough.** `SealedText` inherits `fromWireSync`, which returns the sealed text. If the runtime used every codec that extends `SyncCodecImpl` directly, it would skip the user's code without an error. So it also compares the method.

**Why values used directly come first.** Suppose a row has an encrypted column, whose codec waits, followed by an integer column, whose codec doesn't. If the runtime started the decryption and the integer codec then threw, the row would fail at once, and nobody would be left to handle the decryption's promise. If that one failed too, Node would by default end the process because of an unhandled rejection. In the chosen order, the integer codec throws before any promise exists.

**Why a promise given as a value takes the asynchronous path.** Many codecs return the value they are given, so awaiting `toWire` also resolves a promise that a caller forgot to await. The synchronous method would hand the promise itself to the driver, and `pg` would store it in a text column as `{}` without an error. This keeps a mistake that awaiting every codec forgives from becoming wrong data. The promise is awaited only after the direct values are written. If one of those fails first, the statement reports that failure, and the runtime marks the caller's own promises as handled, so that one that rejects later does not end the process.

**Why a middleware's promises are awaited first.** A codec that is used directly would get the promise itself. If it returns what it is given, the caller would find a promise in the row. If it calculates, it would fail or return something wrong. Awaiting every codec, as ADR 204 had it, resolved the promise in the first case, and a middleware may rely on that. Awaiting the value itself helps in both cases. The price is that a codec's failure in another column is reported only after the row's promises have resolved. If one of them rejects, its error is reported instead. If one never settles, the query hangs.

## Consequences

- A codec that extends `CodecImpl` works unchanged, unless it takes a method off another codec or borrows one, as the bullet on derived methods below describes. When it never waits, its author can make it cheaper by extending `SyncCodecImpl` and turning the two methods into synchronous ones.
- When a codec used directly and one that waits would both fail on a statement's row or parameters, the caller gets the error of the codec used directly, and the waiting codec is not called.
- A derived `fromWire` or `toWire` works only as a method of its own codec, because it calls the synchronous method of the object it is called on. Taken off as a function, it rejects with an error that says how to call it. With `intCodec.fromWire.call(textCodec, wire, ctx)`, the text codec's `fromWireSync` runs, not the integer codec's, so the value can be wrong without an error. If the codec that borrows the method has no `fromWireSync`, the call fails. Write `intCodec.fromWire(wire, ctx)` instead.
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
