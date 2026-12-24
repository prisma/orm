# Slice 2: refuse what the MongoDB ORM cannot store or read faithfully (TML-4380, TML-4381)

Two new refusals in Early Access packages. Both are breaking for code that relies on the silent loss, so both need upgrade instructions.

## Problem

1. `updateFirst((u) => [u.tags.push('a'), u.tags.push('b')])` stores only `b`. `[u.n.inc(1), u.n.inc(2)]` adds 2. No error.
2. Another driver stored a UUID as binary subtype 4. A `Binary` field (`Bytes`) reads its 16 bytes as a `Uint8Array`, and writing them back stores subtype 0. The value is then no longer equal to the other UUIDs. A filter on the field sends subtype 0, so it never finds a subtype 4 value either.

## Behaviour after the change

1. An update callback that returns more than one operation for the same stored field throws `ORM.ARGUMENT_INVALID` before anything is sent, naming the field and both operations. This holds for the same operator twice and for two different operators (today the server refuses those with "Updating the path 'tags' would create a conflict", except in the pipeline form of `upsert`, where the last silently wins). It holds in `updateFirst`, `updateAll`, `updateAndCount` and `upsert`, because all of them compile through `compileFieldOperations`. The message says to use one operation per field, and a second update for another change.
2. A `Binary` field refuses a stored value whose subtype is not 0 with `RUNTIME.DECODE_FAILED`, naming the subtype and saying that a `Bson` field keeps it. Writes are unchanged: subtype 0.

## What settles it

- One operation per field: the user promise already says "One update takes one operation per field, so a second change to `tags` is its own update." "Dot-path field accessor" (ADR 180) says the operators "map directly" to MongoDB's, whose update document holds one operand per operator and field, and the query builder already refuses the same thing with the same code (`foldUpdateOps`, "Update spec collision"). Combining was considered: `$push` twice could become `$each`, and `$inc` twice a sum, but `set` twice, `pull` with `push`, or `pop` twice have no such form, so users would have to know which pairs combine. Combining can still be added later without breaking anyone; refusing later could not.
- Binary: ADR 254 says "A codec refuses … a value its application value cannot hold exactly." It is written about contract values. The MongoDB codecs already apply it to stored ones: `Int64Number` refuses an integer outside the safe range, `Date` one that is not at midnight, and `Json` anything that is not JSON, pointing at `Bson`. A `Uint8Array` cannot hold a subtype. `scalar-types.md` records today's behaviour as "one limitation to know about", with no reason given; this slice reverses that line. The cost: a field that mixes subtypes and is only ever read stops reading. A Prisma 6 schema has no `Bson`, so there the user must move to a Prisma 8 schema first; Prisma 6 itself wrote only subtype 0. Considered: a `Binary` that carries its subtype on the value (lost on any copy, so silent again); a `subtype` argument or a `Uuid` type (new public names; can be added later).
- Subtype 2 is the old form of generic binary. It is refused too, because writing it back changes it and a filter does not match it.

## Notes for the build

- The check belongs in `compileFieldOperations` in `packages/2-mongo-family/5-query-builders/orm/src/field-accessor.ts` and compares stored paths, so `u.tags` and `u('tags')` count as one field. A path and its parent (`u('address').set(…)` with `u('address.city').set(…)`) are refused by the server already; leave that.
- The codec is `binaryDecode` in `packages/3-targets/mongo/1-target/src/core/bson-scalar-helpers.ts`. The driver reads subtype 4 as its `UUID` class, whose type tag is `Binary` and which has `sub_type`. With the client option `promoteBuffers: true` the driver hands over a plain `Buffer` without its subtype, so nothing can be checked; say that in the docs line.
- Look for the same loss elsewhere: any other codec, migration or contract path that rebuilds a `Binary` from bytes.
- Docs to correct: `scalar-types.md` line about subtypes; the user promise's comment, to say the second operation is refused; the skill (`queries-mongo.md` on field operations, `contract.md` where `Bytes` is described); `error-reference.md`; ADR 180, a sentence beside the mutation operators.

## Acceptance criteria

1. Same operator twice, two operators, and `u.tags` with `u('tags')` each throw `ORM.ARGUMENT_INVALID` with the field, for the four methods. Nothing is sent. Unit tests.
2. Operations on different fields, and on two different paths inside one embedded document, compile as before.
3. Reading a stored subtype 4, 5, 2 and 128 value through a `Binary` field, a `Binary[]` list and an embedded document fails with `RUNTIME.DECODE_FAILED` that names the field, the subtype and `Bson`. Subtype 0 round-trips. A `Bson` field keeps subtype 4 across a read and a write. Integration test for subtype 4 and 0, unit tests for the rest.
4. Upgrade instructions exist for both, and the docs above say what the code does.

## Not in this slice

What `upsert` stores on insert, the query builder (its own project), a `Uuid` type.
