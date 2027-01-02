# Slice 2a: the filter of an index holds dates, ObjectIds and other BSON values

Ticket: TML-4504. Pull request: [#31650](https://github.com/prisma/orm/pull/31650). It merges after #31647 and isn't released without it.

**Problem.** An index can have a filter, and then holds only the documents that match it. Somebody wants unique order numbers among the orders of one period, and writes the date into the filter. JSON has no dates, so they write `{ "$date": "2024-01-01T00:00:00Z" }`, which is how MongoDB's Extended JSON spells one. 8.0.1 accepts it, but sends MongoDB an ordinary object with the key `$date`. No order matches that, so the index holds nothing and refuses no repeated number, and nobody is told.

**Outcome.** The filter of an index can hold a date, an ObjectId or any other BSON value, and MongoDB gets that value. So the index holds the documents that its filter names.

Slice 2b needs this: the filter that it gives an optional unique field of type `DateTime` or `ObjectId` has such a value.

## What belongs to this slice

The design is "Values JSON can't hold" in section 2 of the [spec](../spec.md#2-unique-on-an-optional-field-ignores-documents-without-a-value).

- Both languages take the value as Extended JSON, and TypeScript also takes `new Date(…)` and `new ObjectId(…)`. Both give the same contract.
- `contract.json`, `ops.json` and the schema read from a database hold one spelling. `contract emit` refuses another one and shows the right one. A stored contract with another one is refused when it is read, because two spellings would give one index two hashes.
- The value goes all the way: into the command to MongoDB, back when Prisma reads a database, and into `migration.ts` with its import.
- In a contract that 8.0.1 wrote, such an object keeps the meaning that it had. So the first plan after the upgrade sees a difference and replaces the index.
- Numbers in two filters are compared by value, because MongoDB returns a long 5 and a double 5.0 as the same number. Two indexes that differ only in that are refused, because MongoDB can't hold both.
- The upgrade instructions: how to find such filters, how to look for repeated values first, and what to do with indexes that were already replaced when a create failed. They stand alone and don't explain a stopped migration in general.

## What does not

| Part | Where |
| --- | --- |
| Refusing a filter that names a field as the schema does, where documents store it under another name | [Slice 2a-2](../index-filter-checks.md), TML-4560, before GA |
| Refusing a comparison with a whole embedded document, whose order of fields a contract can't keep | The same |
| Refusing a number in a Prisma schema that would be rounded | The same |
| Refusing a value of another type than its field, an unknown field or an operator that MongoDB doesn't take | The same |
| A check for repeated values before an index is dropped and built again | Slice 2b, TML-4460 |
| Repeating a migration that stopped | #31646, TML-4578 |

The first three have nothing to do with BSON values: 8.0.1 accepts such filters too, and gives the same wrong index. If this change makes one of them worse, it belongs here. The comparison on MongoDB 8.0 found two filters whose index changes, and neither change does harm:

- **The schema's name of a field with `{ $lte: MaxKey }` or `{ $gte: MinKey }`:** with 8.0.1 the index held no document, and now it holds every one. Under the stored name such a filter means "every document" too, so the index now holds what its author wrote. It goes to TML-4560 with the check of names.
- **A number beyond the range of a double, such as `1e400`:** 8.0.1 sent `null`, and now `Infinity` is sent, which is what the number rounds to. The upgrade replaces that index.

## Accepted

- The upgrade replaces these indexes, and a unique one now refuses values that it let through before. A plan drops all changed indexes before it creates them. So if a create fails, that index and the ones after it are missing until the values are repaired and the command has run again.
- The type of a filter gets wider, which can break the code of an extension that reads it.
- The written form can't change after GA, because it is part of the hash.

## Done when

It meets these [acceptance criteria](../spec.md#acceptance-criteria) of the spec, for filters that a user writes: 6, 8, 13 and 14. In particular:

- On a real server, an index with each kind of value holds exactly the documents that its filter names. `db verify --strict` and a second plan then report nothing.
- An index that 8.0.1 created with such a filter is reported, and the next plan replaces it.
- Each of the first three rows of the table above was compared with 8.0.1 and gives the same index, except for the two filters named there.
- `contract emit`, its messages and the documentation claim no refusal that left this slice.

## The design behind it

- [Data contract](https://github.com/prisma/orm/blob/main/docs/design/subjects/data-contract.md), "Principles for the artifact": a contract is data that any tool can read and hash, and the same intent gives byte-identical files. So a value has one spelling in it.
- [ADR 274](../../../docs/architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md): a contract is used where no driver is loaded, so reading one builds no BSON value.
- [Principles](https://github.com/prisma/orm/blob/main/docs/design/principles.md), "Feedback before execution": a wrong spelling is refused at `contract emit`, and not found in the database.
- [ADR 317](../../../docs/architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md): which indexes MongoDB takes for the same.

**A review finding** is held against this page. What lies outside becomes a ticket, unless this change causes the fault or makes it worse.
