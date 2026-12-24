# Decisions behind the MongoDB GA plan

Each entry is our best judgment when we made it, with its reason. All of them can be reopened with evidence. Unless it says otherwise, a decision was made with Will on 2026-12-24.

## How we work

- **We reuse the PostgreSQL GA process and quality bar.** We did it once and it worked. The plan for it is on the branch `planning/prisma-8-ga`, and what its coordinator would do differently is in [research/lessons-from-postgres-ga.md](research/lessons-from-postgres-ga.md).
- **Linear holds the work; this branch holds the context.** Linear is good for following tickets, projects and streams, but not for how they are linked or why. The branch must be enough for another agent or a teammate to take over.
- **One session per project.** Each settles its own design, builds it and follows its own pull requests. The coordinator holds the plan and doesn't build.
- **The coordinator is Will's one contact.** Sessions bring their questions to the coordinator, which mediates. See [for-agents.md](for-agents.md).

## Principles

- **The contract holds only what Prisma 8 honours.** It is a contract. When a feature has no equivalent, we build it on its own merits or lower the bar. We don't accept something and then ignore it.
- **The bar does not justify weakening the framework.** If they conflict, the bar moves.
- **A reader of an old schema translates or refuses.** It turns the old format into the current contract of the database the old version built. An old way of writing something is never a reason to add a concept to the framework. The Prisma 7 reader is the model: it turns an implicit many-to-many into an ordinary join model, and refuses `relationMode = "prisma"`. The decision record is ADR 252. It also calls the refusals "a standing list of Prisma 8 features to build", each "designed on its own terms". So a refusal can lead to a feature, when Prisma 8 users need it. It is not by itself a gap that GA has to close.
- **The framework domain doesn't change for this work** (`.agents/rules/never-change-the-framework-domain.mdc`).
- **Breaking changes come first.** GA is the last chance to make them.

## Scope

| Topic | Decision | Reason |
| --- | --- | --- |
| Transactions | In GA | Prisma 6 had them |
| Typed filters and refinable includes | In GA | Everyday queries need them |
| `contract print` | In GA | Without it users port their schema by hand |
| Referential actions (`onDelete`, `onUpdate`) | Not in GA; the reader keeps refusing them | Prisma 8 doesn't imitate foreign keys in the client (ADR 301), and MongoDB has none, so it could not honour the action. The guide explains how to move the work into application code first |
| `NoAction` | Refused too | Prisma 6 treats it like `Restrict` on MongoDB, so accepting it would silently drop a protection. A comment on TML-3339 says that a fix which did so was reverted; we have not found the revert itself. Prisma 6 requires it on self-relations, so those schemas can't be read until the relation fields are removed |

Decided by the coordinator from the principles above, and told to Will, who has not discussed each one:

| Topic | Decision | Reason |
| --- | --- | --- |
| Many-to-many by id lists | The reader translates it to the id list and an ordinary to-many relation | The current contract holds it, and `include` over a list of ids works on `main` unchanged, in both directions (run by project 2.1 on 2026-12-24). Prisma 8 won't keep the two lists in step, as Prisma 6 did |
| `uuid()`, `cuid()` defaults | Translated to `@onCreate(...)` once MongoDB registers those generators | It is the current form on SQL, and new users with text ids need it |
| `@map` inside a composite type | Refused | The contract has no place for it |
| Fields of every collection are part of `storage` | Yes, with the field shape value objects use. Any change to a stored field changes the storage hash, also where Prisma can change nothing in the database | A change the migration system can't see is worse than a migration with no operations (ADR 309). It amends a sentence in ADR 267. The spec still has to say what verify reports on a collection without a validator |
| Our client type | `PrismaMongoClient`, and the import `/orm` becomes `/orm-client` (1.4) | The driver has a class `MongoClient`, and an application may need both in one file. The import follows PostgreSQL |
| Stored files | MongoDB may change what format version 1 holds until it is GA, if an earlier release refuses the new file and doesn't misread it. ADR 331 gets a sentence saying so (1.2) | The compatibility promise covers only what is GA. Raising the version would need a new hook in the framework |
| BSON values in `ops.json` | An operation that holds them says so with a field of its own, and they are written as Extended JSON | Release `8.0.1` refuses an operation with an unknown field. Without the field it would store a date as a subdocument, with no error |
| UUIDs and other binary subtypes | MongoDB gets a `Uuid` type that reads as a string, as on PostgreSQL. Then `Bytes` refuses to read a value that is not plain binary, and names what to use. Built by 1.10 | Today a UUID another service wrote comes back as plain bytes and is written back as something no longer equal, with no error. Our MongoDB types already refuse a stored value they can't hold (ADR 315) |
| Id generators on MongoDB | The MongoDB target declares its own, beside `now`, with a test that both families resolve the same calls alike. No new framework export. Prisma 6's `cuid()` is read as CUID version 2, as the Prisma 7 reader does | The framework rule says that each family keeps its own when the only gain is shared code. ADR 256 rejects a second registry and apply loop, and this adds neither |
| What a managed collection's validator says | It refuses fields the schema doesn't name, accepts exactly the number type in the schema, and requires every list. A migration first writes `[]` where Prisma 6 left a list out | The user promise says that writes which bypass Prisma 8 are checked. A team keeps its Prisma 6 schema as the source, which gives no validators, until Prisma 6 has stopped writing (ADR 252). Loosening can be added later, tightening could not |
| `upsert` on insert | Stores the `create` values. Built by 1.4, not 1.10 | PostgreSQL and Prisma 6 do so |

## Considered and rejected

- **Accept `onDelete` with a warning and leave the cascade to the user.** It keeps the Prisma 6 application running unchanged, but puts a promise in the contract that nothing keeps.
- **Extend the framework's many-to-many relation type to id lists.** That type requires a join table, so this would change what it means.
- **A new definition of GA for MongoDB.** We already have one that worked.

## Still open

| Question | Where it stands |
| --- | --- |
| What names on the client refer to (project 1.4) | Asked Will on 2026-12-24. Proposal: `db.orm.User` by model name, a builder at `db.mql` by collection name, and `db.query(plan)` runs a plan, as on PostgreSQL. ADR 174 and ADR 238 disagree about the ORM's names |
| Literal defaults such as `@default(false)` | Refused for now, because `@default` means a database default and MongoDB has none. Reopened on 2026-12-24 with evidence from project 2.1: in a text scan of 180 public Prisma schemas for MongoDB, 45% have one, and after everything else in 2.1, 116 would still be refused, or 69 if literals were read. The coordinator's view: let MongoDB fill a constant on create, as a Prisma 8 feature for new users, and have the reader translate to it. Mongoose fills constant defaults in the client, and MikroORM does so on every driver ([mikro-orm#7301](https://github.com/mikro-orm/mikro-orm/pull/7301)); TypeORM doesn't on MongoDB, and users report that as a defect. The alternative, dropping the default with a warning, is silent only for optional fields: they would read as null (73 of 306 such defaults in the scan). Will has not been asked yet |
| Whether the reader refuses a schema with `onDelete` or `onUpdate`, or accepts it, stores nothing and warns | Reopened on 2026-12-24. The decision above stands until it is answered. The session on `relationMode = "prisma"` for PostgreSQL (TML-4404) has the same question, and both readers should follow one rule. The coordinator now prefers accepting with one grouped warning: the contract then holds nothing that Prisma 8 ignores, and the old application isn't changed while it runs. 66 of 180 public schemas write one of these arguments. Asked Will |
| Nested writes (TML-4186) | Not discussed. They need transactions to be atomic. PostgreSQL has them. They only add to the API |
| `whereUnique` (TML-4100), relation filters, cursors, query fragments, cache support (TML-4213, TML-4216) | Not discussed. All only add something. PostgreSQL has them |
| `contract infer`, for a database with no Prisma schema | Not discussed. It would have to sample documents |
| Indexes on a field inside an embedded document (TML-4397) | Not discussed. No contract source can describe one, so `db update` drops an index a user made by hand, without asking, and the user has no way to keep it on a managed collection (run on MongoDB 8). The coordinator's view: choose the feature for GA, because embedding is MongoDB's main pattern. None of the 180 schemas in the scan had one, so it doesn't matter for upgrades. To be asked after literal defaults |
| Which deployments we claim: Atlas, sharded, standalone, serverless | Project 5.1 proposes, after trials |
| Which application is the real upgrade | Nobody has proposed one |
