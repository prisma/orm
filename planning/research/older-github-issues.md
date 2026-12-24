---
type: Research
title: "What the older MongoDB issues on GitHub tell us"
description: "161 open issues about MongoDB, mostly in Prisma 6 and earlier, each judged against Prisma 8."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:19:23Z" }
stale_after: "2027-01-07"
---

# What the older MongoDB issues tell us

Product manager, 2026-12-24. 161 open issues in prisma/orm: every one with the label `topic: mongodb` or "mongo" in its title (149), and 12 that name MongoDB only in the text. The file `github-issues.tsv` was complete for the older ones: it lacked only 20 issues about Prisma 8.

**How I read them.** The text of each issue, shortened to about 1,000 characters, and its three most relevant comments, shortened too. Not every comment. Nothing was run. "Read" means read in our code on `main` or on the branch named. Reaction counts are for the issue itself.

## Three things to decide before GA

None had a ticket when I read them. They have since been filed: TML-4459 and TML-4465 (1), TML-4460 (2) and TML-4458 (3). [../rollout.md](../rollout.md), part 4, lists the issues to close when MongoDB is GA.

### 1. A relation doesn't get an index on MongoDB, and does on PostgreSQL

**The user.** The loudest complaint after missing features is speed: queries that read a whole collection (#16916, #14871, #22878, #29000). "We published an app to production ... those performance problems have been detected too late."

**Prisma 8.** The filters themselves are fine: the ORM sends a plain `$match`, without the `$expr` that caused this. But `include('posts')` looks up `posts` by `authorId`. On PostgreSQL "Prisma creates an index for each foreign key on its columns" (`contract.md` in the skill). On MongoDB nothing creates one: the builder makes no index from a relation (read), and `examples/mongo-demo` writes it by hand. Without it, MongoDB reads the whole `posts` collection for every user in the result.

**Why now.** An index is part of the storage hash. If a relation starts to create one after GA, every contract with a relation changes. So "yes" is only possible before GA; a warning can come at any time.

**My view.** A Prisma 8 schema should create the index, as on PostgreSQL, with `index: false` to leave it out. The reason holds on both databases, and MongoDB's own way of working gives no reason to differ. It costs writes and memory for relations nobody loads from the other side. The Prisma 6 reader must not add it, because it describes the database as it is (ADR 252); `contract emit` can name the relations without one. Suggested owner: 1.9 or a small project of its own. It changes hashes, so it belongs in the release with 1.1 and 1.2.

### 2. `@unique` on an optional field allows one document without a value

**The user.** `email String? @unique`. The second user without an email can't be saved: duplicate key, `{ email: null }`. #3419 (27 reactions), #13444, #17689, #20217. One comment: "This problem broke our entire DB schema."

**Prisma 8.** The same. MongoDB indexes a missing value as null, and `@unique` takes no option for it (read). PostgreSQL allows any number of nulls, so an agent that knows PostgreSQL writes this without a second thought, and it fails in production with the second user. `@@unique([email], sparse: true)` helps only while the field is left out: a sparse index still holds an explicit `null`, and our own docs write `bio: null`.

**It meets another decision.** TML-4385 will require a unique index on the key of a one-to-one relation. For an optional key that forces users into this trap, as Prisma 6 did in three of these issues.

**Why now.** Refusing it, or changing the index that `@unique` creates, breaks contracts after GA. Only a warning could come later.

**My view.** `@unique` on an optional field should mean what it means on PostgreSQL: unique among the documents that have a value. That needs a partial index, and somebody must first run whether MongoDB uses it for `where({ email })`. If it doesn't, refuse the bare form and name the two things to write instead. The Prisma 6 reader keeps the plain index, because that is what the database has. Suggested owner: 1.9, together with TML-4385.

### 3. A relation between a `String` and an `ObjectId` is accepted and finds nothing

**The user.** `levelId String` beside `id String @db.ObjectId`, with `@db.ObjectId` forgotten. The relation is empty, with no error. #15702, #18489, #19172, #12608 and probably #14928. Each took a maintainer to explain.

**Prisma 8.** The builder doesn't compare the two types (read, `buildRelation`). `$lookup` never matches text with an ObjectId. A to-many include then returns `[]` in silence, which is wrong data, the second point of the bar.

**Why now.** Refusing it after GA breaks accepted contracts.

**My view.** Refuse it. Project 2.1 already adds this rule for lists of ids; extend it to single keys, in every source. In a Prisma 6 schema the relation works in one direction today (#12608), so there the message must say what adding `@db.ObjectId` does to stored text.

## What a running project should know

- **3.2 Typed filters.** `contains`, `startsWith` and case-insensitive search must escape the text: `username+tag@domain.com` was not found and matched another address (#18803), and "1." matched "11" (#25711). A filter on a list of embedded documents must send `$elemMatch`, not `$expr`, or it can't use its index (#28176). It needs a typed way to ask for a missing field, apart from `null` (#12555, #23862, #17137, #25800), and `has` inside embedded documents (#19503).
- **3.1 Transactions.** Accept a read preference, read concern and write concern (#26740, #16360, #11939). Write conflicts will be users' first surprise: 300 updates of one document failed in Prisma 6 (#24932). Name the error and show the retry. A database called `admin`, which DigitalOcean puts in its URL, can't hold a transaction (#7967).
- **1.10 ORM wrong data.** Its change also fixes a speed problem users called a "deal breaker for pagination": `include` with a limit joined every document first (#20416). `main` still does; the branch limits before it joins. Keep a test for that order.
- **1.6 Reads.** A filter on a default value misses documents that lack the field (#27589). Filling the read makes this more visible: the row says `true` and `where({ bool: true })` doesn't find it. The guide should advise writing the values first.
- **1.4 Client API.** `connect()` must fail when the server is away (#25418); already in the spec. Test an `upsert` whose update changes the filtered field (#29223).
- **2.1 Reader.** One-sided id lists are the fourth most wanted item (#12725): "we were going to switch from Mongoose to Prisma, only to find out that one way relationships aren't supported". Prisma 8 schemas will accept them. Test `@ignore` on an id (#19033). Decide `@default(null)` (#25724).
- **5.1 Proof.** Compare with Mongoose as well as the driver, and check with `explain` that reads by id, by `in` and through `include` use an index. Try a small Atlas cluster: it refuses pipelines of more than 50 stages (#15197). The docs must say that Cosmos DB and DocumentDB are not claimed (#11921, #13205).
- **4.1 Docs.** `db.raw` sends values as they are, so an id must be an `ObjectId` and a date a `Date`. Its first example should show that: the answer to #15013 has 79 reactions.

## Scope: what belongs in Later and isn't there

All of these only add something.

| Feature | Evidence |
| --- | --- |
| Ordinary full-text search (`$text`). The index can be declared, but not queried except through `db.raw`. Later names only Atlas Search | #9413, 65 reactions |
| Bulk writes: many updates, each with its own values. `db.raw` lacks `bulkWrite` too | #8238, 191 reactions, all databases |
| Relations from inside embedded documents | #10102, #14848, #23331: 20 reactions |
| Typed maps with free keys, and lists of lists. `Json` and `Bson` hold them untyped | #14481, #15676: 20 reactions |
| Collation as an option of a query | #13292 |
| Write concern and read preference for one operation | #11939, #26740 |
| Updating the matching elements of an embedded list | #20941 |
| Generated values such as `@updatedAt` inside embedded documents | #16629 |
| Placing nulls in a sort | #16728 |

Four of the five most wanted MongoDB requests are done or planned: TTL indexes, time series, one-sided relations, and unique indexes that skip missing values (as an option). The fifth is full-text search. That is worth a line in the announcement, because the comments on #28423 ask whether MongoDB still has a future in Prisma.

## Every issue

*Repeats*: Prisma 8 has the problem today. *Could repeat*: nothing prevents it yet, or it is untested. *Planned*: a project covers it. *Already better*: Prisma 8 does it, or doesn't have the problem. *Later*: additive, not in GA. *Not ours*: not about Prisma 8 on MongoDB, declined, or without a known cause.

| Issue | Reactions | Verdict | What users met, and Prisma 8 | Where it belongs |
| --- | --- | --- | --- | --- |
| [#8238](https://github.com/prisma/orm/issues/8238) | 191 | Later | Update many documents, each with its own values. 191 reactions, all databases. No bulk write, not even in `db.raw` | Add to Later |
| [#5430](https://github.com/prisma/orm/issues/5430) | 107 | Already better | TTL index. Prisma 8 declares one (`expireAfterSeconds` on `@@index`) | 4.1: show it |
| [#9413](https://github.com/prisma/orm/issues/9413) | 65 | Later | Full-text search. The text index can be declared (`@@textIndex`); no typed `$text` query, only `db.raw` | Add to Later |
| [#13669](https://github.com/prisma/orm/issues/13669) | 53 | Planned | Time-series collections | 1.1, 1.9 |
| [#12725](https://github.com/prisma/orm/issues/12725) | 30 | Planned | Many-to-many with ids on one side only. 2.1 accepts it in a Prisma 8 schema | 2.1 |
| [#3419](https://github.com/prisma/orm/issues/3419) | 27 | Repeats | A unique index allows only one document without the value. `sparse` can be written on `@@unique`, not on `@unique`, and nothing warns | 1.9 |
| [#7305](https://github.com/prisma/orm/issues/7305) | 17 | Already better | Data migrations. Prisma 8 has them | 2.3 uses them |
| [#10879](https://github.com/prisma/orm/issues/10879) | 17 | Planned | Filter inside a `Json` field. A dot path is possible through filter classes; not checked by types | 3.2: keep an untyped path |
| [#8135](https://github.com/prisma/orm/issues/8135) | 16 | Already better | `$jsonSchema` validators. Prisma 8 derives them | 1.1 |
| [#16916](https://github.com/prisma/orm/issues/16916) | 15 | Could repeat | 10 to 20 times slower than Mongoose. Prisma 8 sends a plain `$match`, without `$expr` (read) | 5.1 |
| [#10102](https://github.com/prisma/orm/issues/10102) | 12 | Later | Relation from a field inside an embedded document. No contract source can write one from a value object | Add to Later |
| [#14871](https://github.com/prisma/orm/issues/14871) | 12 | Could repeat | `in` and lookups by id did not use indexes | 5.1 |
| [#14753](https://github.com/prisma/orm/issues/14753) | 11 | Planned | UUID type | 1.10 |
| [#22878](https://github.com/prisma/orm/issues/22878) | 11 | Already better | `$expr` bypasses indexes. Not sent by the ORM (read) | 5.1: prove with `explain` |
| [#6723](https://github.com/prisma/orm/issues/6723) | 10 | Planned | Discriminators | 1.5 |
| [#14481](https://github.com/prisma/orm/issues/14481) | 10 | Later | Fields the schema does not name, and maps with free keys. `Json` or `Bson` holds one; reads pass unknown fields through, a managed collection refuses to store them | Add typed maps to Later; 4.1 explains |
| [#15676](https://github.com/prisma/orm/issues/15676) | 10 | Later | Lists of lists. `Json` or `Bson` only | Add to Later |
| [#26210](https://github.com/prisma/orm/issues/26210) | 10 | Later | Vector search. A typed stage exists; no command creates the index | Later has it; 1.7 must leave room for the command |
| [#12571](https://github.com/prisma/orm/issues/12571) | 9 | Already better | `addToSet`. Exists | - |
| [#25418](https://github.com/prisma/orm/issues/25418) | 9 | Planned | `$connect()` does not fail when the server is away. Same today with the application's own client | 1.4 |
| [#9789](https://github.com/prisma/orm/issues/9789) | 8 | Not ours | Reset the database. The steering list declines commands that reset | - |
| [#12637](https://github.com/prisma/orm/issues/12637) | 8 | Already better | Decimals. Exist | - |
| [#12751](https://github.com/prisma/orm/issues/12751) | 8 | Planned | `db push` deletes an index made by hand. `db update` does the same, without asking. All index kinds can be declared, apart from fields inside embedded documents (2.1) and dropped options (1.9) | 2.1, 1.9 |
| [#26740](https://github.com/prisma/orm/issues/26740) | 8 | Planned | Read preference for one transaction | 3.1: an option of `db.transaction` |
| [#11921](https://github.com/prisma/orm/issues/11921) | 7 | Could repeat | Azure Cosmos DB. `db sign` will refuse one that reports a version below 7.0; never tried | 5.1, 4.1: say it is not claimed |
| [#12933](https://github.com/prisma/orm/issues/12933) | 7 | Planned | Stack overflow on an embedded type that contains itself. Ours decodes one level | 1.6 |
| [#26717](https://github.com/prisma/orm/issues/26717) | 7 | Already better | Wildcard indexes. Exist | - |
| [#13205](https://github.com/prisma/orm/issues/13205) | 6 | Could repeat | Amazon DocumentDB. As Cosmos DB | 5.1, 4.1 |
| [#13292](https://github.com/prisma/orm/issues/13292) | 6 | Planned | Collation. Indexes and collections declare it; only `db.raw` can pass one with a query, so an index with its own collation goes unused by the ORM | Later: a query option. 1.2 fixes the collection default (TML-3612) |
| [#15759](https://github.com/prisma/orm/issues/15759) | 6 | Already better | Switch off emulated referential actions. Prisma 8 carries none out | 2.1 |
| [#17137](https://github.com/prisma/orm/issues/17137) | 6 | Planned | Find a nested value that is missing. `null` matches null and missing in Prisma 8 (documented) | 3.2 |
| [#18552](https://github.com/prisma/orm/issues/18552) | 6 | Already better | Dates inside `Json`. `Bson` holds them | 4.1: name `Bson` |
| [#18803](https://github.com/prisma/orm/issues/18803) | 6 | Could repeat | Insensitive search reads `+` as a pattern. We have no text operators yet; the only way today is an unescaped `$regex` | 3.2: escape the text |
| [#29000](https://github.com/prisma/orm/issues/29000) | 6 | Already better | As #22878 | 5.1 |
| [#11862](https://github.com/prisma/orm/issues/11862) | 5 | Not ours | Misleading error in a nested write. No nested writes yet | Nested writes, Later |
| [#14848](https://github.com/prisma/orm/issues/14848) | 5 | Later | Relations from embedded documents, as #10102 | Add to Later |
| [#20157](https://github.com/prisma/orm/issues/20157) | 5 | Already better | Upsert without an id. `upsert` takes any filter | 1.4 |
| [#15013](https://github.com/prisma/orm/issues/15013) | 4 | Repeats | An id as text in a raw query matches nothing. Builder: same defect. `db.raw`: by design it sends what it gets | 1.3; 4.1 for `db.raw` |
| [#16360](https://github.com/prisma/orm/issues/16360) | 4 | Already better | Reads from secondaries failed because Prisma 6 used transactions. Prisma 8 uses none by itself, and the URL option reaches the driver | 3.1 keeps it so; 5.1 |
| [#16504](https://github.com/prisma/orm/issues/16504) | 4 | Could repeat | Broken connections in serverless. Prisma 8 uses the Node.js driver, which retries | 5.1 |
| [#16735](https://github.com/prisma/orm/issues/16735) | 4 | Already better | Wrong type for raw results. Typed as unknown rows | - |
| [#21506](https://github.com/prisma/orm/issues/21506) | 4 | Planned | Embedded type that contains itself | 1.6 |
| [#22176](https://github.com/prisma/orm/issues/22176) | 4 | Planned | Find documents of the wrong type; one of them fails the whole read | 1.6: its messages give the query |
| [#24932](https://github.com/prisma/orm/issues/24932) | 4 | Could repeat | 300 updates of one document at once failed with write conflicts, because each ran in a transaction. Ours is one atomic command. The problem returns inside `db.transaction` | 3.1: name the error and show the retry |
| [#27432](https://github.com/prisma/orm/issues/27432) | 4 | Not ours | Adapters for databases other than SQL. Prisma 8 targets are extensions | - |
| [#28423](https://github.com/prisma/orm/issues/28423) | 4 | Already better | No Rust engine, use the `mongodb` package. True in Prisma 8. The comments ask whether MongoDB still has a future here | Announcement (rollout) |
| [#8837](https://github.com/prisma/orm/issues/8837) | 3 | Not ours | Embedded documents on SQL | - |
| [#11939](https://github.com/prisma/orm/issues/11939) | 3 | Later | Write concern for one operation. Through the URL or client only | Add to Later; 3.1 for transactions |
| [#12151](https://github.com/prisma/orm/issues/12151) | 3 | Already better | AWS authentication. The Node.js driver has it; not tried | 5.1 |
| [#14036](https://github.com/prisma/orm/issues/14036) | 3 | Planned | Unique key inside an embedded document | 2.1; `whereUnique` is Later |
| [#17464](https://github.com/prisma/orm/issues/17464) | 3 | Already better | Capped collections. In TypeScript | 2.2 for schemas |
| [#18465](https://github.com/prisma/orm/issues/18465) | 3 | Already better | Raw results with `$date` and `$oid`. `db.raw` returns driver values | 1.3 decodes the builder's |
| [#23331](https://github.com/prisma/orm/issues/23331) | 3 | Later | As #10102 | Add to Later |
| [#23862](https://github.com/prisma/orm/issues/23862) | 3 | Already better | `null` did not find missing fields. In Prisma 8 it does | 3.2 keeps it |
| [#10060](https://github.com/prisma/orm/issues/10060) | 2 | Planned | Refuse an unsupported server | 1.8 |
| [#13444](https://github.com/prisma/orm/issues/13444) | 2 | Repeats | An optional one-to-one needs a unique index, which then allows one document without a partner | 1.9, before TML-4385 |
| [#14190](https://github.com/prisma/orm/issues/14190) | 2 | Already better | Partial update inside an embedded document. Works by dot path | - |
| [#15083](https://github.com/prisma/orm/issues/15083) | 2 | Could repeat | Cosmos DB, as #11921 | 5.1 |
| [#20058](https://github.com/prisma/orm/issues/20058) | 2 | Not ours | Type error with `Partial<Model>` | - |
| [#20751](https://github.com/prisma/orm/issues/20751) | 2 | Already better | Driver options. Pass your own `mongoClient` | - |
| [#27312](https://github.com/prisma/orm/issues/27312) | 2 | Planned | Missing list inside a list of embedded documents reads as null | 1.6 |
| [#9566](https://github.com/prisma/orm/issues/9566) | 1 | Could repeat | Sharded collections refused writes in a transaction | 5.1, 3.1 |
| [#9654](https://github.com/prisma/orm/issues/9654) | 1 | Later | Introspection with mixed types | `contract infer`, Later |
| [#11707](https://github.com/prisma/orm/issues/11707) | 1 | Later | Introspection runs out of memory | `contract infer`, Later |
| [#12524](https://github.com/prisma/orm/issues/12524) | 1 | Later | Relation filter `some` finds nothing | Relation filters, Later |
| [#14477](https://github.com/prisma/orm/issues/14477) | 1 | Later | Introspection on Cosmos DB | `contract infer`, Later |
| [#18633](https://github.com/prisma/orm/issues/18633) | 1 | Could repeat | Date range finds nothing: a date given as text, or the wrong field type | 1.3: refuse or convert |
| [#20387](https://github.com/prisma/orm/issues/20387) | 1 | Already better | Embedded document as `_id`. Accepted by the contract (read) | 2.1 checks the reader |
| [#20522](https://github.com/prisma/orm/issues/20522) | 1 | Already better | `push` inside an embedded document. By dot path | - |
| [#25955](https://github.com/prisma/orm/issues/25955) | 1 | Planned | Compound unique index with embedded fields | 2.1 |
| [#28176](https://github.com/prisma/orm/issues/28176) | 1 | Could repeat | A filter on a list of embedded documents cannot use its index, because Prisma 6 sent `$expr` | 3.2: send `$elemMatch` |
| [#7967](https://github.com/prisma/orm/issues/7967) | 0 | Could repeat | DigitalOcean's URL names the database `admin`, where transactions fail | 3.1: a clear error |
| [#8305](https://github.com/prisma/orm/issues/8305) | 0 | Already better | Collections cannot be created in a transaction on 4.2. Below our minimum | - |
| [#10101](https://github.com/prisma/orm/issues/10101) | 0 | Planned | Index on embedded fields | 2.1 |
| [#11463](https://github.com/prisma/orm/issues/11463) | 0 | Not ours | Windows firewall prompt from the Rust driver | - |
| [#11803](https://github.com/prisma/orm/issues/11803) | 0 | Not ours | Text accepted as a raw filter. Ours takes a document | - |
| [#11968](https://github.com/prisma/orm/issues/11968) | 0 | Not ours | Unclear TLS error from the Rust driver | 5.1: look at our errors on Atlas |
| [#11988](https://github.com/prisma/orm/issues/11988) | 0 | Not ours | Optional fields are required in the model type. By design in Prisma 8 too | - |
| [#12283](https://github.com/prisma/orm/issues/12283) | 0 | Not ours | Wording of an error about a list as id | - |
| [#12380](https://github.com/prisma/orm/issues/12380) | 0 | Planned | Sharded clusters | 5.1 |
| [#12555](https://github.com/prisma/orm/issues/12555) | 0 | Planned | Tell null from missing. A read gives null for both, by design; a filter can use `MongoExistsExpr`, which is undocumented | 3.2: a typed operator |
| [#12608](https://github.com/prisma/orm/issues/12608) | 0 | Repeats | A key stored as text beside an ObjectId id: one direction of the relation is empty | 2.1, 1.6 |
| [#12830](https://github.com/prisma/orm/issues/12830) | 0 | Planned | Filter on one field of an embedded document | 3.2 |
| [#12836](https://github.com/prisma/orm/issues/12836) | 0 | Planned | Filter on one position of a list (`serial.0`) | 3.2: check dot paths with a number |
| [#12891](https://github.com/prisma/orm/issues/12891) | 0 | Already better | `Infinity`. The `Float` type holds it (read) | - |
| [#13667](https://github.com/prisma/orm/issues/13667) | 0 | Not ours | TLS error during introspection | - |
| [#13901](https://github.com/prisma/orm/issues/13901) | 0 | Not ours | Wrong error for a wrong embedded value | - |
| [#14267](https://github.com/prisma/orm/issues/14267) | 0 | Planned | Unique index fails on duplicates. The apply stops with clear advice (inventory) | - |
| [#14534](https://github.com/prisma/orm/issues/14534) | 0 | Already better | Skip an update that changes nothing. MongoDB does it | - |
| [#14607](https://github.com/prisma/orm/issues/14607) | 0 | Already better | Timeout options ignored. The Node.js driver reads them | - |
| [#14815](https://github.com/prisma/orm/issues/14815) | 0 | Already better | A `Date` in a raw command was stored as text. `db.raw` hands it to the driver. In migration files we had the same fault | 1.2 |
| [#14900](https://github.com/prisma/orm/issues/14900) | 0 | Not ours | Generator metadata | - |
| [#14928](https://github.com/prisma/orm/issues/14928) | 0 | Later | Relation filter finds nothing | Relation filters, Later; cause as #15702 |
| [#15197](https://github.com/prisma/orm/issues/15197) | 0 | Could repeat | Small Atlas clusters refuse pipelines of more than 50 stages. Our `upsert` puts all fields in one stage (read) | 1.4 keeps it so; 5.1 tries it |
| [#15498](https://github.com/prisma/orm/issues/15498) | 0 | Not ours | Fluent relations. Declined | - |
| [#15702](https://github.com/prisma/orm/issues/15702) | 0 | Repeats | `levelId String` beside an ObjectId `id`: the relation finds nothing, with no error. Our builder does not compare the types either (read) | 2.1 |
| [#15776](https://github.com/prisma/orm/issues/15776) | 0 | Planned | `@map` on an id list | 2.1 refuses it |
| [#15871](https://github.com/prisma/orm/issues/15871) | 0 | Planned | Text in an `Int` field | 1.6 |
| [#16245](https://github.com/prisma/orm/issues/16245) | 0 | Later | Introspection writes invalid names | `contract infer`, Later |
| [#16517](https://github.com/prisma/orm/issues/16517) | 0 | Could repeat | Dropped connections on Atlas | 5.1 |
| [#16629](https://github.com/prisma/orm/issues/16629) | 0 | Later | `@updatedAt` and `now()` inside an embedded document. Refused | Add to Later |
| [#16728](https://github.com/prisma/orm/issues/16728) | 0 | Later | Place nulls in a sort | Add to Later |
| [#17085](https://github.com/prisma/orm/issues/17085) | 0 | Already better | Division turned a `BigInt` into a double that could not be read. Ours reads a whole double | - |
| [#17287](https://github.com/prisma/orm/issues/17287) | 0 | Not ours | Crash on a native type | - |
| [#17689](https://github.com/prisma/orm/issues/17689) | 0 | Repeats | As #13444 | 1.9 |
| [#17733](https://github.com/prisma/orm/issues/17733) | 0 | Not ours | Views need `_id` | Views are not planned |
| [#18489](https://github.com/prisma/orm/issues/18489) | 0 | Repeats | As #15702: `include` is always empty | 2.1 |
| [#19033](https://github.com/prisma/orm/issues/19033) | 0 | Planned | `@ignore` on the id moved the default to another field | 1.1, 2.1: test it |
| [#19172](https://github.com/prisma/orm/issues/19172) | 0 | Repeats | As #15702 | 2.1 |
| [#19367](https://github.com/prisma/orm/issues/19367) | 0 | Planned | Local replica set in Docker | 4.1 (TML-2313) |
| [#19503](https://github.com/prisma/orm/issues/19503) | 0 | Planned | `has` on a list inside an embedded document | 3.2 |
| [#19566](https://github.com/prisma/orm/issues/19566) | 0 | Later | Client-side encryption | In Later |
| [#20008](https://github.com/prisma/orm/issues/20008) | 0 | Repeats | As #15013 | 1.3, 4.1 |
| [#20217](https://github.com/prisma/orm/issues/20217) | 0 | Repeats | As #13444, on a tree | 1.9 |
| [#20416](https://github.com/prisma/orm/issues/20416) | 0 | Planned | `include` with `take` gets slower as the collection grows. `main` still joins before it limits | 1.10: fix is written; keep its test |
| [#20574](https://github.com/prisma/orm/issues/20574) | 0 | Could repeat | Relation filter crashes on a null list | 3.2: handle null and missing lists |
| [#20759](https://github.com/prisma/orm/issues/20759) | 0 | Not ours | Decimals in an `Int[]` stored as zeros. Ours refuses a fraction in an `Int` | - |
| [#20941](https://github.com/prisma/orm/issues/20941) | 0 | Later | Update the matching elements of an embedded list. Only `db.raw` | Add to Later |
| [#21116](https://github.com/prisma/orm/issues/21116) | 0 | Already better | Slow type checking. Measured, no problem | 5.1 adds it to CI |
| [#21154](https://github.com/prisma/orm/issues/21154) | 0 | Not ours | Pool metrics | - |
| [#21306](https://github.com/prisma/orm/issues/21306) | 0 | Planned | Compound unique index on embedded fields | 2.1 |
| [#21529](https://github.com/prisma/orm/issues/21529) | 0 | Already better | `undefined` dropped half of an `OR`. Prisma 8 refuses `undefined`; the builder does not yet | 1.3 |
| [#21723](https://github.com/prisma/orm/issues/21723) | 0 | Planned | Compound index with an embedded list | 2.1 |
| [#22002](https://github.com/prisma/orm/issues/22002) | 0 | Could repeat | `contains` failed on some stored text | 3.2: use a `$regex` filter, not `$expr`; try invalid UTF-8 |
| [#22110](https://github.com/prisma/orm/issues/22110) | 0 | Planned | Delete by an embedded field | 3.2 |
| [#23912](https://github.com/prisma/orm/issues/23912) | 0 | Not ours | Crash in a nested write | - |
| [#24527](https://github.com/prisma/orm/issues/24527) | 0 | Already better | Optional embedded fields can be left out on create | - |
| [#24604](https://github.com/prisma/orm/issues/24604) | 0 | Planned | Filter for an empty list misses null and missing lists | 1.6 states it; 4.1 needs the recipe |
| [#25050](https://github.com/prisma/orm/issues/25050) | 0 | Not ours | Writes stopped; cause never found | - |
| [#25595](https://github.com/prisma/orm/issues/25595) | 0 | Planned | `Int` is stored as a long | 2.1; the guide says so |
| [#25711](https://github.com/prisma/orm/issues/25711) | 0 | Could repeat | `startsWith` reads a dot as "any character" | 3.2: escape the text |
| [#25724](https://github.com/prisma/orm/issues/25724) | 0 | Planned | `@default(null)`, so that null is stored instead of nothing | 2.1: decide with `@onCreate(...)` |
| [#25762](https://github.com/prisma/orm/issues/25762) | 0 | Not ours | A default reads as null; not reproduced | 1.6 covers a missing value |
| [#25800](https://github.com/prisma/orm/issues/25800) | 0 | Planned | As #12555 | 3.2 |
| [#25822](https://github.com/prisma/orm/issues/25822) | 0 | Planned | Raw results are not decoded | 1.3 |
| [#26362](https://github.com/prisma/orm/issues/26362) | 0 | Already better | Sign-in through OIDC. The Node.js driver has it; not tried | 5.1 |
| [#27589](https://github.com/prisma/orm/issues/27589) | 0 | Repeats | A filter on a default value misses documents that lack the field. Prisma 8 fills the read, not the filter | 1.6; 2.3 and the guide |
| [#27947](https://github.com/prisma/orm/issues/27947) | 0 | Not ours | `deleteMany` hangs; no cause found | - |
| [#28517](https://github.com/prisma/orm/issues/28517) | 0 | Not ours | Crash without a schema | - |
| [#28853](https://github.com/prisma/orm/issues/28853) | 0 | Not ours | Invalid variable name in a generated query | - |
| [#29223](https://github.com/prisma/orm/issues/29223) | 0 | Planned | `upsert` returns a count instead of the document | 1.4: test an update that changes the filtered field |
| [#30310](https://github.com/prisma/orm/issues/30310) | 0 | Already better | Empty variant fails at run time. Looks fixed (read) | 1.5 |
| [#30459](https://github.com/prisma/orm/issues/30459) | 0 | Planned | Binary subtype lost | 1.10 |
| [#30460](https://github.com/prisma/orm/issues/30460) | 0 | Already better | Unknown codec. Fixed | - |
| [#30461](https://github.com/prisma/orm/issues/30461) | 0 | Already better | Extreme decimals. Accepted as intended | - |
| [#30464](https://github.com/prisma/orm/issues/30464) | 0 | Already better | Two hashes for one contract. Fixed | - |
| [#30465](https://github.com/prisma/orm/issues/30465) | 0 | Already better | Copied code. Fixed | - |
| [#30466](https://github.com/prisma/orm/issues/30466) | 0 | Already better | Superseded | - |
| [#30467](https://github.com/prisma/orm/issues/30467) | 0 | Planned | Which update fields count as set. Still undocumented | 4.1 |
| [#30468](https://github.com/prisma/orm/issues/30468) | 0 | Already better | Superseded | - |
| [#30471](https://github.com/prisma/orm/issues/30471) | 0 | Planned | Variant fields undecoded through the base | 1.5 |
| [#30472](https://github.com/prisma/orm/issues/30472) | 0 | Already better | Fixed | - |
| [#30513](https://github.com/prisma/orm/issues/30513) | 0 | Already better | Fixed | - |
| [#30514](https://github.com/prisma/orm/issues/30514) | 0 | Already better | Fixed | - |
| [#30516](https://github.com/prisma/orm/issues/30516) | 0 | Planned | `upsert` mistakes a document for a new one | 1.4 |
| [#30517](https://github.com/prisma/orm/issues/30517) | 0 | Planned | `create()` returns a null id | 1.10 |
| [#30765](https://github.com/prisma/orm/issues/30765) | 0 | Planned | Transactions | 3.1 |
| [#30781](https://github.com/prisma/orm/issues/30781) | 0 | Planned | Creates through the base | 1.5 |
| [#30782](https://github.com/prisma/orm/issues/30782) | 0 | Planned | Text ids in the builder | 1.3 |
| [#30783](https://github.com/prisma/orm/issues/30783) | 0 | Planned | Variants in the builder | 1.5 |
| [#30784](https://github.com/prisma/orm/issues/30784) | 0 | Already better | Fixed | - |

## What I did not check

- Nothing was run. That a relation without an index makes MongoDB read the whole collection, and that a partial unique index serves an equality filter, both need a run with `explain`.
- Issues closed on GitHub, and discussions.
- That no ticket exists: I searched Linear by a few keywords.
