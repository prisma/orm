# The indexes a MongoDB schema implies are the ones it gets

Linear project: "MongoDB GA: the indexes a schema implies are the ones it gets", in the initiative MongoDB GA

## The problem

Three cases where a schema means one thing on PostgreSQL and another on MongoDB. All were read in the code, none was run.

1. `author User @relation(fields: [authorId], references: [id])`. On PostgreSQL Prisma creates an index on `authorId`. On MongoDB it creates none, and `include('posts')` makes MongoDB read the whole `posts` collection for every user in the result. Slow reads are the loudest complaint in the older MongoDB issues.
2. `email String? @unique`. PostgreSQL allows any number of rows without an email. MongoDB indexes a missing value as null, so the second document without one fails with a duplicate key. `sparse: true` helps only while the field is left out, not when it holds `null`. prisma/orm#3419 and three more.
3. A one-to-one relation whose key has no unique index is accepted (TML-4385). SQL refuses it. Requiring `@unique` there would push every optional one-to-one into case 2.

An index is in the storage hash, so all three have to be settled before GA. Evidence: `planning/research/older-github-issues.md`, "Three things to decide before GA", 1 and 2.

## What Will knows

He agreed the MongoDB GA bar and that PostgreSQL is the reference for MongoDB unless its idioms give a strong reason to differ. He is being told today that this project exists. He hasn't seen a design.

## What the design says

- PostgreSQL's rule for relations: ADR 161. An index that backs a foreign key is an entry of its own with a name, `index: false` leaves it out, and no second one is made when another index already covers the columns. The skill's `contract.md`: "Prisma creates an index for each foreign key on its columns".
- MongoDB indexes carry names, and `mergeRedundantIndexes` removes a plain index beside an equal unique one (ADR 317, and "Authoring" in "10. MongoDB Family"). An index whose first keys are the relation's also serves it; say when no new one is needed.
- ADR 252: the Prisma 6 reader describes the database as it is and adds no index. It keeps the plain unique index, because that is what the database holds. A team that moves to a Prisma 8 schema then gets new indexes from its first migration. On a large collection that costs time, so the plan must say so, and `contract print` (project 2.2) has to be able to write a schema that doesn't change them.
- "Code must be explicit and unambiguous, never magical" is one of the vision's values. ADR 161 settled it for PostgreSQL in favour of the index. Say why the same holds here, or why it doesn't.

My guess for case 2 is a partial index over documents that hold a value. MongoDB uses a partial index only when it can tell from the filter that no other document could match, so run first whether `where({ email })` uses it, with `explain`, on 7.0 and 9.0, for text, numbers, ObjectIds and dates. Look at sorting and at `upsert` too. If it isn't used, refuse the bare form and name what to write.

The contract-fields session (kurtz-37) is changing the same builder. Agree the order with it. The one-to-one rule comes last.
