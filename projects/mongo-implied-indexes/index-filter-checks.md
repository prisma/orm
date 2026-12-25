# Slice 2a-2: refuse an index filter that can't work (TML-4560)

## Why now

A MongoDB index can have a filter, and holds only the documents that match it. When the filter can match no document, the index is built and holds nothing. A unique one then refuses no repeated value, and nobody is told. `contract emit` knows enough to refuse most of these filters. It has to begin before MongoDB is Generally Available, because after that a release may not refuse a schema that an earlier one accepted ([compatibility policy](../../docs/oss/versioning.md#what-stays-compatible)). Loosening a check later is always possible.

Example: `placed_at` is a `DateTime`.

```prisma
@@index([placed_at], filter: "{\"placed_at\": {\"$gte\": 1704067200000}}")
```

MongoDB compares a range only within one type, so no date matches a number. Emit refuses it and shows the value to write: `{"$date": "2024-01-01T00:00:00Z"}`.

## Where the checks apply

Checks A and B rest on what the documents of a collection can hold. For a `managed` collection the contract decides that: its validator is strict and closed (`additionalProperties: false`), so a document can't hold a field the contract doesn't list or a value of another type. For a `tolerated`, `external` or `observed` collection Prisma does not own the shape of the documents, and its index may describe one that exists. So **A and B apply only to managed collections**. Check C applies to every collection, because it is about what MongoDB accepts.

All three run when a contract is built, for every source. None runs when a stored contract is read: a contract that an earlier release emitted stays readable.

## A. A field that no document can hold

Refused: a path that no document of the collection has, by stored names. That settles the open question of the ticket. The old reason for accepting an unknown name, that documents may hold fields the contract doesn't describe, is wrong for a managed collection. When a known name is close, the message suggests it.

Accepted:
- a field that any model of the collection stores, a variant's included;
- a field that the contract lists without a model field (`unmappedFields`, such as Prisma 6's `@ignore`);
- a position in a list, and anything below a field whose content the contract doesn't describe, such as `Json` or a map.

The check for a schema name in place of the stored one (#31650) stays, on every collection, with its own message.

## B. A value that the field can't have

The types come from the data type of the field's codec (`bsonTypes`), as for the validator.

- **Comparisons, equality and `$in`:** the value has to be of a type that MongoDB compares with one of the field's types. The four number types compare with each other. `MinKey` and `MaxKey` compare with everything.
- **`null`** only on a field that may be absent or null.
- **`$type`** has to name at least one type the field can have; the alias `number` stands for the four.
- **A list field** is compared by element, or as a whole with an array.
- **Equality and `$in` on an enum or a discriminator:** the value has to be one of its stored values. A misspelled value is the same silent failure, and the validator lists the values already.
- **A field whose type lists no `bsonTypes`** accepts any value, so nothing is refused.

When several models share the collection, a value is refused only if it fits the field in none of them. Contradictions between conditions, such as `> 5` and `< 3`, are not looked for.

The message says what the field holds, what the filter has, and what to write, in the language of the source. For a number or a text on a date field, and a text on an ObjectId field, it gives the converted value.

## C. An operator that a partial filter can't have

MongoDB refuses `$ne`, `$exists: false`, regular expressions and others only when the index is created, and `db update` has dropped the old index by then. Emit refuses every operator that no supported server version accepts, as a list of accepted ones, so a misspelled operator is refused too. The list is measured on 7.0, 8.0, 8.3 and 9.0, not taken from the documentation. An operator that only some of these versions accept is accepted here. When a later MongoDB accepts more, the list grows.

For `$ne` and `$exists: false` the message says what is possible instead, only where something is.

## D. mongosh syntax in a Prisma schema

`ISODate("…")`, `ObjectId("…")`, `NumberLong(…)`, `new Date(…)` and keys without quotes give only "Expected a valid JSON object". The message comes from `json()` in the framework's PSL parser, which must not change. The MongoDB attribute specs wrap that reader with one of their own, which looks at the text and names the JSON form.

## Upgrade

A filter that is refused now may belong to an index that exists. The instructions say:
- how to find such filters: `prisma contract emit` names each;
- that correcting one replaces the index, and that a unique index which held nothing until now can meet repeated values. The user decides about those documents; how to look for them is described in `mongo-missing-indexes`.

The pull request ticks "Bug fix" and "Rejects input that an earlier release accepted".

## Not part of it

A filter in a hand-written `createIndex` in `migration.ts`, which has no contract to check against. For check C it may be cheap there too; if it isn't, a ticket.

## Done when

1. Each refusal has a test for the Prisma schema and for TypeScript, with the whole message.
2. A test creates one index per accepted operator on a real server, and shows that MongoDB refuses each operator emit refuses.
3. For each kind of value in B, a test on a real server shows that a refused filter matches no document the validator accepts, and that the value the message suggests matches one. This guards against refusing something that works.
4. Every filter that Prisma writes itself, such as those for optional unique fields (slice 2b), passes.
5. The examples, fixtures and a contract read from a Prisma 6 schema emit as before.
6. The upgrade instructions are followed once by a fresh agent.

## To settle by looking, before building

- Whether `contract infer` writes filters it reads from a database. If so, what it writes for a filter that A, B or C refuses.
- Whether the check is simpler on the built contract's `documentShapes`, which are keyed by stored name and hold the unmapped fields, than on the definition, where the check of names is now. One walk is better than two, and #31651 brings `resolveIndexPath`.
