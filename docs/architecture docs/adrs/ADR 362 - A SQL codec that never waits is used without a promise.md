# ADR 362 — A SQL codec that never waits is used without a promise

## Status

Accepted.

## At a glance

A codec converts a value between the form the database driver exchanges and the form the application holds. Most codecs do that with a plain calculation. Such a codec extends `SyncCodecImpl` and writes two ordinary methods:

```ts
import type { DataTypeValue } from '@internal/framework-components/codec';
import { SyncCodecImpl } from '@internal/sql-relational-core/ast';

class PgTextCodec extends SyncCodecImpl<'pg/text@1', readonly ['equality'], string, string> {
  toWireSync(value: string) { return value; }
  fromWireSync(wire: string) { return wire; }
  fromDataTypeValue(value: DataTypeValue<string>) { return value.value; }
  toDataTypeValue(input: string) { return this.dataTypeValueOf(input); }
}
```

`SyncCodecImpl` derives the asynchronous `toWire` and `fromWire` that every codec has. The SQL runtime calls `toWireSync` and `fromWireSync` instead where it can, and then the value costs no promise. A codec that has to wait, for example for a decryption key, extends `CodecImpl` and writes `async toWire` and `async fromWire`.

## Decision

1. **The `Codec` interface does not change.** `fromWire` and `toWire` return promises on every codec, and any caller may await them ([ADR 204](ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)). `SyncCodecImpl` is an addition in the SQL family, exported beside the SQL codecs.
2. **The runtime decides for each column and each parameter.** A codec is used directly when it extends `SyncCodecImpl` and its asynchronous method for that direction is still the derived one. Every other codec is awaited. One awaited column does not change how the others in its row are read.
3. **An override is always called.** A class that extends one of our codecs and overrides only `fromWire` is read through that override, and its values are written directly. The same holds the other way round for `toWire`.
4. **Direct values come first.** In a row, and in the parameters of a statement, every direct value is converted before anything that waits is started.
5. **A list column is awaited.** The target's list decoder takes the list apart and awaits each element.
6. **One decoder reads every row.** It takes a row as an object keyed by column name or as a list of values in column order. When a column name repeats, the last value counts, which is what an object built from the row holds.

## Why

Reading a row of six columns through asynchronous methods makes at least six promises, although no codec that Prisma ships for a SQL database waits for anything. For a query that returns hundreds of rows, those promises cost more CPU than the conversions do.

**Why direct values come first.** Suppose a row has an encrypted column, whose codec waits, followed by an integer column, whose codec doesn't. If the runtime started the decryption and the integer codec then threw, the row would fail at once, and nobody would be left to handle the decryption's promise. If that one failed too, Node would end the process because of an unhandled rejection. In the chosen order, a direct codec that throws does so before any promise exists.

**Why the check is on the method, not on the class.** A user's class may extend one of our codecs and override only `fromWire`, for example to trim a value. It inherits `fromWireSync`, which doesn't trim. Looking only for `fromWireSync` would skip the user's code without an error.

## Consequences

- A codec written for `CodecImpl` works unchanged. Its author gains speed by extending `SyncCodecImpl` and renaming the two methods, when neither of them waits.
- When a direct codec and a waiting one both fail in one row, the caller gets the direct codec's error, and the waiting codec is not called.
- The call context a codec receives while reading is built once for a column of a statement, so every row of that column gets the same object.
- A test lists the codecs of every SQL target and extension in the repository. A codec that doesn't qualify has to be named there with the reason.
- MongoDB's codecs are always awaited.

## Alternatives considered

- **Let `fromWire` return a value or a promise.** Every caller that uses the result as a promise would break, and each one would have to handle both.
- **A flag on the codec, such as `sync: true`.** The flag and the methods can disagree, most easily in a subclass that inherits the flag and overrides a method. Comparing the methods cannot go wrong that way.
- **Detect a codec that doesn't wait by calling it.** The first call would already have made its promise, and a codec may wait for one value and not for the next.
- **Read the whole row through the asynchronous path when any column needs it.** One list column or one encrypted column would then make every other column in the row slower.
- **Put the class in the framework.** Only the SQL runtime reads values this way, and the class's methods take the SQL family's call context, which names the column.
