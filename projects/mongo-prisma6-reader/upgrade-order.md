# The order of a move from Prisma 6 to Prisma 8 on MongoDB

The one list that the guide in prisma/web, the skill and the trial upgrade follow. Each MongoDB GA project checks the steps that rest on its work and corrects them here, or tells neville-65. A step nobody has run says so.

**The idea.** Prisma 8 reads the Prisma 6 schema until Prisma 6 has stopped writing. Until step 7 the database gets no validator, so everything up to there can be undone by deploying the old code. Rehearse steps 6 to 8 on a copy of the database.

**Projects:** 1.1 contract fields, 1.2 migration values, 1.4 client API, 1.6 document reads, 1.10 ORM wrong data, 1.11 implied indexes, 2.1 this one, 2.2 `contract print`.

## 1. Set up, and see what stops you

1. Install Prisma 8 beside Prisma 6 (`prisma orm init` prints the steps) and point `prisma.config.ts` at the Prisma 6 schema.
2. Run `contract emit`. It lists every construct it refuses in one run. Edit those, in the order each message gives. Each edit reaches the running Prisma 6 application, so where a message says to write values first, do that before you deploy the edit. *(2.1)*
3. Read its warnings. They change nothing yet, and steps 2 and 4 use them: relations whose referential action Prisma 8 won't perform *(2.1)*, lists of ids it won't keep in step *(2.1)*, relations with no index *(1.11)*.

## 2. Prepare the data while Prisma 6 runs

1. Run the script that finds documents that do not fit, and repair what a read would refuse. *(1.6; one script with undeclared fields too, 1.1)*
2. Write missing lists and literal defaults into old documents. Prisma 6 reads them the same before and after, and filters start to find them. Prisma 6 keeps leaving out lists that your code doesn't set, so step 6 repeats this for lists. *(1.6, 1.1)*
3. Add `@@index` to the Prisma 6 schema for each relation the warning names, and run Prisma 6's `db push`. Without it, an include in Prisma 8 can read a whole collection for each parent. *(1.11)*

## 3. Sign

1. `contract emit`, then `db sign` on every database.
2. Repeat both after every change to the Prisma 6 schema, after Prisma 6's `db push`. Never `db update` in this phase: Prisma 6 owns the database. *(1.1)*

## 4. Move the code, one call at a time

1. **Reads first.** Compare results with Prisma 6 for a while. A read fails on a document that does not fit, and names it. *(1.6)*
2. **Then writes.**
   - A delete moves only when its referential action has a replacement in your code: delete or update the related documents yourself, in a transaction. *(2.1)*
   - A `connect` or `disconnect` on a list of ids becomes a write on both sides, in a transaction, as long as any Prisma 6 code reads the other side. *(2.1)*
   - New `cuid()` ids look different from the old ones and don't sort with them. To keep the old kind, pass the id. *(2.1)*

## 5. Stop Prisma 6 from writing

1. Deploy the application without the Prisma 6 client everywhere, and check that no old instance, job or script still writes with it.
2. Stop using Prisma 6's `db push`: after step 7 it would change the indexes back. *(1.11)*
3. For each other program that writes to a collection, either describe every field it writes, or make the collection `tolerated`, so that it gets no validator. *(1.1, 2.2)*

## 6. Clear what would stop the validators

1. Run the script again. It must now also find fields the schema does not name, such as Mongoose's `__v` and fields dropped years ago. Remove or declare them. *(1.1, 1.6)*
2. Write missing lists again. The migration does it too, but only on collections Prisma manages. *(1.1)*
3. Decide about each `@ignore` field: delete its values, declare it, or make the collection `tolerated` because another program uses it. *(1.1)*

## 7. Hand the schema to Prisma 8

1. `contract print` writes the Prisma 8 schema from the Prisma 6 one. *(2.2; until it exists, port by hand, with every index's name in `map:`)*
2. Point the config at it, then `contract emit` and `migration plan`. The plan has no index changes. It writes missing lists and defaults, and adds a validator to each managed collection. Anything else means the new schema does not describe the database, so correct the schema and plan again. *(1.1, 1.11)*
3. `db migrate` on each database, **then** deploy the application with the new contract. In the other order, reads of documents without a list or a default fail. *(1.6)*
4. `db verify`, and remove Prisma 6.

## 8. Take the new behaviour, one step at a time

Remove `index: false` from one relation and `nullsDistinct: false` from one unique index at a time, plan, and migrate. *(1.11)*

## Not settled

| Question | Who |
| --- | --- |
| Is it one script for steps 2 and 6? The review asks for it | 1.1 and 1.6 |
| A key stored as text to an ObjectId id: repaired in step 1, or left out of the contract and repaired after step 5 | 2.1, with the coordinator |
| What Prisma 6's `db push` does after step 7, run | 1.11 |
| Whether steps 2.2 and 6.2 also fill a stored `null` | 1.1 and 1.6 |
| The whole list, run once from start to end | the trial upgrade, 2.3 |
