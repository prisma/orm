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

This changes one part of [ADR 204](ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md), which had the runtime await every codec. The `Codec` interface stays as that record describes it: `fromWire` and `toWire` return promises on every codec, and any caller may await them.

1. **A codec is used directly when its synchronous method is known to do the same as its asynchronous one.** To read, that means that the codec extends `SyncCodecImpl` and its `fromWire` is still the derived one. To write, the same holds for `toWire`. Every other codec is awaited.
2. **An override is always called.** This class extends one of our codecs and overrides only `fromWire`. It is read through the override, and its values are still written directly:

   ```ts
   class TrimmedText extends SqlTextCodec {
     override async fromWire(wire: string, ctx: SqlCodecCallContext) {
       return (await super.fromWire(wire, ctx)).trim();
     }
   }
   ```

3. **The choice is made for each column and each parameter.** One awaited column does not change how the others in its row are read. A list column and a list parameter are always awaited, because a target's list decoder, which others can write, awaits each element.
4. **Values used directly come before anything that waits**, in a statement's rows and in its parameters. The ORM client, which reads the rows of an `.include()` itself, goes through a row in order and awaits each value that needs it before it reads the next.

## Why

Reading a row of six columns through asynchronous methods makes at least six promises, although no codec that Prisma ships for a SQL database waits for anything. For a query that returns hundreds of rows, those promises are a large part of what the query costs our own code.

**Why the class alone is not enough.** `TrimmedText` inherits `fromWireSync`, which doesn't trim. If the runtime used every codec that extends `SyncCodecImpl` directly, it would skip the user's code without an error. So it also compares the method.

**Why values used directly come first.** Suppose a row has an encrypted column, whose codec waits, followed by an integer column, whose codec doesn't. If the runtime started the decryption and the integer codec then threw, the row would fail at once, and nobody would be left to handle the decryption's promise. If that one failed too, Node would by default end the process because of an unhandled rejection. In the chosen order, the integer codec throws before any promise exists.

## Consequences

- A codec that extends `CodecImpl` works unchanged. When it never waits, its author can make it cheaper by extending `SyncCodecImpl` and renaming the two methods.
- When a codec used directly and one that waits would both fail on a statement's row or parameters, the caller gets the first one's error, and the waiting codec is not called.
- When a second copy of the package that holds `SyncCodecImpl` is installed, a codec that extends the class from the other copy is awaited. It works, and costs what it did before.
- A codec's call context ([ADR 207](ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)), which can name the column being read, is built once for each column of a statement, not once for each value.
- A test finds the codecs of every SQL target and extension in the repository. One that has to wait must be named there with the reason, so a new codec cannot miss the direct path unnoticed.
- MongoDB's codecs are always awaited.

## Alternatives considered

- **Let `fromWire` return a value or a promise.** Every caller that uses the result as a promise would break, and each one would have to handle both.
- **A flag on the codec, such as `sync: true`.** The flag and the methods can disagree, most easily in a subclass that inherits the flag and overrides a method. Comparing the methods cannot go wrong that way.
- **Call `fromWire` and look whether the result is a promise.** An `async` method always returns one, whether it waited or not.
- **Await the whole row when any column needs it.** One list column or one encrypted column would then make every other column in the row slower.
- **Put the class in the framework.** Only the SQL family uses codecs this way, and the methods take the SQL family's call context.
