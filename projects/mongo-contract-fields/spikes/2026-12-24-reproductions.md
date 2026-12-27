# What runs showed before building

## The published 8.0.1-ea.0 and the new format (criterion 9)

Run on 2026-12-24 with `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 from npm, on MongoDB 8.0. The project was the repository's saved sample of an 8.0.1 MongoDB project. A `documents` key was added by hand to every collection.

**The format change is safe.** The old release refuses the new files and writes nothing.

| New file | What 8.0.1-ea.0 does |
| --- | --- |
| `contract.json` | `db verify`, `db migrate`, `db update`, `db sign` and `migration plan` stop with `CONTRACT.VALIDATION_FAILED`: "storage.namespaces.unbound.entries.collection.users.documents must be removed", and advise to emit again. `migration status` shows the graph and warns with `CONTRACT.UNREADABLE`. The client throws the same text when it is created |
| Snapshots only, under their right new hashes, with an old `contract.json` | `migration plan` stops with the same error, naming the snapshot. `db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. `db verify`, `db sign`, `db update` and `migration status` do not read the snapshots, and are right about the old contract |

The contract signatures in the database were the same before and after.

**A database the new release has changed.** The signature of Prisma's own collections was set to a hash 8.0.1-ea.0 does not know. Every command and the client still work. So a team can go back: restore the project's files, and sign with the old contract.

## The defects, on the published packages

`main` at a992a9c81c has one later change to the MongoDB packages, to `include()`, which these cases do not use.

| Case | Result |
| --- | --- |
| `title` gets a stored name `t` on a `tolerated` collection | Confirmed. The hash stays `af1f0ffd`. `db verify` passes, `db update` and `migration plan` plan nothing for it |
| Prisma 6: `title` replaced by `headline`, emitted and signed again, then moved to Prisma 8 | Confirmed. The hash stays `1a9b1bb8`, and `db sign` says "unchanged". `migration plan` stops: "Remove field title from collection Doc would lose the values", and offers `--rename Doc.title:Doc.headline` |
| A Prisma 6 `@ignore` field, moved to Prisma 8 | Confirmed. The plan does not mention it. `db migrate` stops with `MIGRATION.PRECHECK_FAILED`: the document "has \"legacy\", a field the new validator does not name" |
| The collection of an `@@ignore` model | `migration plan` does not mention it. `db update` asks to drop it, and `db verify --strict` reports it as declared by no contract |
| A model that embeds itself, with no `owner` | Confirmed. It emits, and `db init` applies it |
| `DateTime` to `Date` | Confirmed. `db update` plans nothing and signs, and the next read fails with `RUNTIME.DECODE_FAILED`. `--convert Doc.day` is refused: "its type does not change". For a value object's field it warns that "the validator change checks the documents and fails the apply", which is not so |

## Migrations with no operations: the riskiest assumption holds

A value object's field was renamed on a `tolerated` collection, which moves the hash and leaves nothing to do in the database.

`migration plan` writes the migration and says so ("Planned 0 operation(s) … What changed: value object \"V\""). `migration status` shows it as pending, `db migrate` applies it and signs, `db verify` passes, and `migration status` then shows it as applied. `db update` signs directly with the same explanation. `db verify` before that says which contract the database has and what to run.

The same run shows the gap slice B3 closes: nothing says that existing documents still hold the old field name. It has to cover value objects on such collections too.

## An `int` in a `double` or `long` field

On MongoDB 8.0, with the published packages and a contract whose validator was widened by hand to accept `int` for `Float`, `BigInt` and `Int64Number`:

- `db update` from the narrow database plans "Update validator on Doc" and nothing else; a second run plans nothing, and strict verify passes.
- The ORM reads the `int` as the right JavaScript value in fields, optional fields, lists and a value object.
- Equality, `lt` and sorting treat `int` 5, `long` 5 and `double` 5.0 alike, in the ORM and the pipeline builder. So does equality on a list and on a whole value object.
- A unique index refuses `5.0` beside `int` 5. `inc` works, and turns the `int` into the field's own type.
- A `decimal` is still refused.

## Not run

What pairing root models by position does. Slice A3 ran it later: a rename that only reorders two models made `db update` refuse the plan, "Cannot cast field level in collection items: the collection stores several root models". No wrong cast was carried out.
