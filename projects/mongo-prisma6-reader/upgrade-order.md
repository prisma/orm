# The order of a move from Prisma 6 to Prisma 8 on MongoDB

The one list that the guide in prisma/web, the skill and the trial upgrade follow. Each MongoDB GA project checks the steps that rest on its work and corrects them here, or tells neville-65. A step nobody has run says so.

**The idea.** Prisma 8 reads the Prisma 6 schema until Prisma 6 has stopped writing. Until step 7 the database gets no validator, so up to there you can go back by deploying the old code. The values that steps 2 and 6 write stay, which is harmless, because Prisma 6 reads those documents the same. Two things in step 6 are final: deleting the values of an `@ignore` field, and removing fields the schema does not name. Rehearse steps 6 to 8 on a copy of the database.

**Projects:** server versions (`projects/mongo-server-versions`), 1.1 contract fields, 1.2 migration values, 1.4 client API, 1.6 document reads, 1.10 ORM wrong data, 1.11 implied indexes, 2.1 this one, 2.2 `contract print`.

## 0. Check the server and the driver

*(Server versions. Neither refusal is built yet, so this text ships with the release that holds them.)* The guide opens with:

> **Check your server first.** Prisma 8 needs MongoDB 7.0 or later; Prisma 6 also ran on older versions. Run `db.version()` in `mongosh`. If it reports a version below 7.0, upgrade the server before you start: `prisma db sign` and every migration command refuse it. MongoDB itself supports 7.0 until 31 August 2027, and a Prisma 8 release after that date may stop supporting it.
>
> We don't test Azure Cosmos DB or Amazon DocumentDB, and don't claim that Prisma 8 works on them. If one reports a version below 7.0, it is refused.

The application needs the driver `mongodb` 7.6 or later, or 8. One that shares a connection with Mongoose 9 needs a version Mongoose accepts too, today `~7.9`.

## 1. Set up, and see what stops you

1. Install Prisma 8 beside Prisma 6 (`prisma orm init` prints the steps) and point `prisma.config.ts` at the Prisma 6 schema.
2. Run `contract emit`. It lists every construct it refuses in one run. Edit those, in the order each message gives. Each edit reaches the running Prisma 6 application, so where a message says to write values first, do that before you deploy the edit. *(2.1)*
3. Read its warnings. They change nothing yet, and steps 2 and 4 use them: relations whose referential action Prisma 8 won't perform *(2.1)*, lists of ids it won't keep in step *(2.1)*, relations it leaves out because the key is text and the id an ObjectId *(2.1)*, relations with no index *(1.11)*.

## 2. Prepare the data while Prisma 6 runs

1. Run the script that finds documents that do not fit, and repair what a read would refuse. It only reads, and ships in the `prisma-8` skill (prisma/orm#31620, still in review). Run it after you install the new `@prisma/orm-mongo` and before you deploy, because it reads through the installed version, and an earlier one accepts these documents. After `contract emit`, from the root of the application: `node --env-file=.env <skill>/references/scripts/find-unreadable-documents.ts <contract.json>`. It takes the URL from `DATABASE_URL`, which must name the database. Options: `--collection <name>`, `--values` (prints stored values), `--ids <count>`, and `--extensions <module>` when the contract needs extensions. It exits with 0 when nothing is refused, 1 when something is, and 2 when it could not run or finish. Repair the documents one by one, after a copy, as the upgrade instruction `mongo-reads-refuse` says; the guide links to it and copies no commands. The script also reports fields the schema does not name, which only step 6 needs gone. For an id of the wrong type, convert the stored values to the declared type. Add `@db.ObjectId` instead only when every stored value is an ObjectId, because it also changes what Prisma 6 writes. The script also reports a relation whose two fields are stored as different types. Converting the keys to the declared type makes nothing worse in Prisma 6: a filter on the key, a filter by the parent and an include of the list each found one document before and both after, in both directions (run). *(1.6, with checks from 1.1; a later slice adds the cutover checks)*
2. Write missing lists and literal defaults into old documents, where the key is missing or `null`. Prisma 6 reads them the same before and after, and filters start to find them. The update covers top-level lists only. A list missing inside a composite type reads as `null` in Prisma 6, also in a list of composites, while a stored `null` there reads as `[]`. Prisma 8 gives `[]` in every case, so code that checks for `null` changes when it moves (run). One exception reads better after: Prisma 6 fails today on a document without a required enum whose default member has `@map`. Prisma 6 keeps leaving out lists that your code doesn't set, so step 6 repeats this for lists. *(1.6, 1.1)*

   ```js
   // a list
   db.users.updateMany({ tags: { $eq: null, $not: { $type: 'array' } } }, { $set: { tags: [] } })
   // a field that is not a list
   db.users.updateMany({ active: null }, { $set: { active: true } })
   ```

   Don't use `{ tags: null }` for a list: it also matches a list that holds a `null`, so `['a', null]` would become `[]` (both run on MongoDB 7.0).
3. For each required relation whose document may be gone, clean up the documents that point at nothing, or write `author User?` in the Prisma 6 schema and keep the key required. An include fails otherwise. The `?` changes the relation's type in the Prisma 6 client too, so its code may need a check for `null`. *(1.6)*
4. Add `@@index` to the Prisma 6 schema for each relation the warning names, and run Prisma 6's `db push`. Without it, an include in Prisma 8 can read a whole collection for each parent. Building an index on a large collection takes time and load. `db push` is reported to delete indexes made by hand (prisma/orm#12751, read), so check what it will do first if you have any. *(1.11)*
5. Rename each collection whose name begins with `prisma_`, such as that of a model with `@@map("prisma_locks")`. From prisma/orm#31698 on, those names belong to Prisma, and a contract that stores a model in one can't be signed (`prisma_swap_` is the exception). Rename the collection in the database and in `@@map`, and deploy that with Prisma 6 before step 3. Stop writes to the collection from the rename until the deploy is complete: old code that still writes to the old name makes MongoDB create that collection again (not run). Until TML-4599 is done, `db sign` only says that the collection is missing, although it is there. *(prisma/orm#31698)*
6. Look at each `Bytes` field that another program writes, the id included. If it holds UUIDs, Prisma 8 refuses to read them, and a filter by one finds nothing, without an error. Until step 7, leave the field out with `select`, and read or filter it with `db.raw`. A model whose id holds UUIDs stays on Prisma 6 until then. In step 7 the field becomes `Uuid`; if it also holds plain bytes, the script of the upgrade instruction `mongo-uuid-and-binary-subtypes` rewrites them, with every program that uses the field stopped. A field that only Prisma writes needs nothing. *(prisma/orm#31629)*

## 3. Sign

1. `contract emit`, then `db sign` on every database.
2. Repeat both after every change to the Prisma 6 schema, after Prisma 6's `db push`. Never `db update` in this phase: Prisma 6 owns the database. *(1.1)*

3. A team that signed with `8.0.1-ea.0` emits and signs again with the new release before step 7. The saved copy of its contract can be out of date, and step 7 plans from that copy: in a run it offered to rename a field dropped long before. *(1.1)*

4. From now on don't run Prisma 6's `db pull` without looking at the result: it brings in Prisma 8's own collections (`prisma_signatures`, `prisma_config`, `prisma_ledger`) as models. `db push` leaves them alone (both run). *(2.1)*

## 4. Move the code, one call at a time

1. **Reads first.** Compare results with Prisma 6 for a while. One document that does not fit fails the whole read, and the error names the first one. A `Json` field that holds a date, an ObjectId or a UUID can't be repaired before step 7: leave it out with `select`, and declare it `Bson` in the Prisma 8 schema. *(1.6)*
2. **Then writes, creates before deletes.** A delete with a referential action moves only after all code that creates the related documents, or gives them another parent, has moved.
   - A delete moves only when its referential action has a replacement in your code: delete or update the related documents yourself. A transaction keeps those writes together, but it does not by itself replace `onDelete`: when another transaction adds a post for the user at the same moment, both commit and the post is left without its user (run on MongoDB 7.0 to 9.0). They conflict only if adding a post also changes the user, such as a count of posts, everywhere the application gives a user a post. The skill shows that form. Prisma 6 code that still creates posts doesn't change the user, so the form protects nothing until that code has moved, or does the same in a Prisma 6 transaction (not run). *(2.1; the transactions project)*
   - A `connect` or `disconnect` on a list of ids becomes a write on both sides, in a transaction, as long as any Prisma 6 code reads the other side. *(2.1)*
   - New `cuid()` ids look different from the old ones and don't sort with them. To keep the old kind, pass the id. *(2.1)*

## 5. Stop Prisma 6 from writing

1. Deploy the application without the Prisma 6 client everywhere, and check that no old instance, job or script still writes with it.
2. Stop using Prisma 6's `db push`: after step 7 it would change the indexes back. *(1.11)*
3. For each other program that writes to a collection, choose. Either the schema describes every field it writes, and the program writes values each type accepts and leaves out no required field and no list, because after step 7 MongoDB refuses such a write. Or the collection becomes `tolerated` in the Prisma 8 schema of step 7.1, so that it gets no validator. The migration then writes nothing there, so write its lists and defaults by hand in step 6. If the other program goes on leaving them out, declare those fields optional in the Prisma 8 schema, or reads fail after step 7. *(1.1, 1.6, 2.2)*

## 6. Clear what would stop the validators

1. Write missing lists and literal defaults again, where the key is missing or `null`. On collections Prisma manages, the migration does it too. On a collection that becomes `tolerated` it does not, and reads stop filling them, so there this step is required. *(1.1, 1.6)*
2. Decide about each `@ignore` field: delete its values, declare it, or make the collection `tolerated` because another program uses it. *(1.1)*
3. Run the script last, and close to step 7.3 if another program still writes. Now also act on the fields the schema does not name, such as Mongoose's `__v` and fields dropped years ago: remove or declare them. *(1.6, 1.1)*

## 7. Hand the schema to Prisma 8

1. `contract print` writes the Prisma 8 schema from the Prisma 6 one. *(2.2; until it exists, port by hand, with `map:` on every index, `index: false` on every relation that no index serves, and `nullsDistinct: false` on every unique index with an optional field)*
2. Point the config at it, then `contract emit` and `migration plan`. A correct plan has no index changes. It writes missing lists and defaults, adds a validator to each managed collection, and warns that MongoDB will then refuse writes that do not fit, from any program. It asks about each `@ignore` field the new schema leaves out, and the answer to delete adds an operation. A project with no migrations also gets a baseline migration that describes the database as it was, which `db migrate` skips. Anything else means the new schema does not describe the database, so correct the schema and plan again. *(1.1, 1.11)*
3. `db migrate` on each database, **then** deploy the application with the new contract. In this order no read fails, because the old contract still reads the migrated documents. In the other order, reads of documents without a list or a default fail. If `db migrate` stops partway, what it did stays, some validators included; run it again to finish. *(1.6, 1.1)*
4. `db verify`, and remove Prisma 6.

## 8. Take the new indexes, one at a time

On a large collection, do this in a quiet period. *(1.11)*

1. **Relations.** Remove `index: false` from one relation, plan and migrate. It builds an index such as `authorId_1`.
2. **Unique indexes on optional fields.** First look for queries that lose their index: sorting by the field, `<`, "is not null", `where({ email: null })`, and for `@@unique([orgId, email])` a query on `orgId` alone. An `@@index` keeps them fast. Then remove `nullsDistinct: false` **and** `map:` in the same edit. The new index, such as `email_1_not_null`, is built before the old one is dropped. With the old name kept, MongoDB can't hold both, so the old one goes first and nothing enforces uniqueness in between.

## 9. Repair the relations that were left out

For a key stored as text to an ObjectId id, one relation at a time. *(2.1; not run yet)*

1. Change the field to `ObjectId`, and plan with `migration plan --delete Session.userId`. Despite its name, the statement keeps the field: the migration casts each text to an ObjectId and changes the validator, and stops at a value that isn't one. For values no cast converts, `--convert Session.userId` leaves a placeholder for your own update. (Both planned; not applied to a database yet.)
2. Migrate, then deploy the application with the new contract.
3. Add the relation, and replace the two queries with an include.

Between the migration and the deploy, the running application fails to read a converted document, because it expects text, and its writes of text are refused. To avoid that, add a second field instead (`userOid ObjectId?`), write both, fill it from the first, move the code and the relation to it, and then remove the first.

## Not settled

| Question | Who |
| --- | --- |
| What Prisma 6's `db push` does after step 7, run | 1.11, in the manual QA of its second slice |
| Whether converting an id, not only the keys that refer to it, leaves Prisma 6's results the same in step 2.1, run | 1.6 |
| `db migrate` skips the baseline on a signed database. The published guide shows it; to be run again with the new release | the trial upgrade |
| The whole list, run once from start to end | the trial upgrade, 2.3 |
