# Open items

Every open item this repository records, in one place: what Prisma 8 cannot do yet, surprises people hit when they use it, and changes the team's Drive process needs. Each line names a Linear ticket, which holds the detail and the status. The list was checked against the code and Linear on 2026-12-18.

**Adding an item.** File a Linear ticket that stands on its own (what happens, where in the code, why it matters, what done looks like), then add one line for it under its area here. A surprise someone hit while using Prisma 8 goes under [Gotchas](#gotchas), through the `record-gotcha` skill. A change the Drive process needs goes under [Drive](#drive). **Closing an item.** When its ticket is done or dropped, delete its line in the same pull request, or in the next one that touches this page.

## Contents

- [SQL ORM client](#sql-orm-client) (15)
- [SQL query builder](#sql-query-builder) (18)
- [MongoDB](#mongodb) (15)
- [Schema language and contract](#schema-language-and-contract) (23)
- [Migrations](#migrations) (88)
- [CLI and contract infer](#cli-and-contract-infer) (18)
- [Types and values](#types-and-values) (4)
- [Extensions and codecs](#extensions-and-codecs) (14)
- [Observability](#observability) (1)
- [Packaging and release](#packaging-and-release) (8)
- [Upgrade from Prisma 7](#upgrade-from-prisma-7) (4)
- [Docs](#docs) (7)
- [Repository and CI](#repository-and-ci) (12)
- [Gotchas](#gotchas)
- [Drive](#drive) (7)

## SQL ORM client

- Design how the ORM client builds a write that returns rows, without relying on a rewrite rule that merges a read and a write — [TML-3941](https://linear.app/prisma-company/issue/TML-3941)
- List operations: query, filter and mutate — [TML-2913](https://linear.app/prisma-company/issue/TML-2913)
- SQL ORM: nested relation writes beyond create, connect and disconnect (update, upsert, delete, set) — [TML-2781](https://linear.app/prisma-company/issue/TML-2781)
- Many-to-many junctions: support target keys that are unique and non-null but not the id — [TML-2933](https://linear.app/prisma-company/issue/TML-2933)
- IncludeRefinementCollection drops scalar reducers for hasMany relations attached with .relations() — [TML-3150](https://linear.app/prisma-company/issue/TML-3150)
- SQL ORM: where({}) counts as a filter in the types but adds none, so deleteAll() after it deletes every row — [TML-3425](https://linear.app/prisma-company/issue/TML-3425)
- SQL ORM: whereUnique cannot be used inside an include refinement — [TML-4099](https://linear.app/prisma-company/issue/TML-4099)
- SQL ORM: a nested connect or disconnect with an incomplete unique key links the first row that matches the rest — [TML-4101](https://linear.app/prisma-company/issue/TML-4101)
- SQL ORM: upsert with an empty update still updates the existing row — [TML-4111](https://linear.app/prisma-company/issue/TML-4111)
- The SQL ORM cannot write BigInt, interval or Bytes members of a value object — [TML-4136](https://linear.app/prisma-company/issue/TML-4136)
- The MySQL, MariaDB and SQLite clients let transaction() run when the contract does not require interactive transactions — [TML-4169](https://linear.app/prisma-company/issue/TML-4169)
- SQL ORM client has no contains, startsWith or endsWith, so a search on user input must build a LIKE pattern by hand — [TML-4183](https://linear.app/prisma-company/issue/TML-4183)
- updateAll and deleteAll refuse a limit, so a batched update or delete of a large table takes two queries — [TML-4184](https://linear.app/prisma-company/issue/TML-4184)
- Grouped aggregates have no orderBy or take, so top-N falls back to sorting in JavaScript — [TML-2531](https://linear.app/prisma-company/issue/TML-2531)
- Explicit opt-in for writes that match every row, with the same empty-filter checks at compile time and run time in both ORMs — [TML-3909](https://linear.app/prisma-company/issue/TML-3909)

## SQL query builder

- BUG: TypedSql generates references with incorrect extension — [TML-801](https://linear.app/prisma-company/issue/TML-801)
- TypedSQL metadata utilities — [TML-1509](https://linear.app/prisma-company/issue/TML-1509)
- prisma typed-sql pull command — [TML-1510](https://linear.app/prisma-company/issue/TML-1510)
- Offline TypedSQL aware prisma generate — [TML-1511](https://linear.app/prisma-company/issue/TML-1511)
- HAVING operands are typed as number while aggregate results are bigint or decimal strings — [TML-3151](https://linear.app/prisma-company/issue/TML-3151)
- SQL builder has no string functions such as replace, so a data migration that rewrites text needs raw SQL — [TML-3376](https://linear.app/prisma-company/issue/TML-3376)
- Type AdapterProfile.capabilities as CapabilityMatrix, so the Postgres adapter renders against its own profile — [TML-3493](https://linear.app/prisma-company/issue/TML-3493)
- SQL builder has no arithmetic, conditional or date-and-time expressions — [TML-3509](https://linear.app/prisma-company/issue/TML-3509)
- SQL builder has no UNION ALL — [TML-3518](https://linear.app/prisma-company/issue/TML-3518)
- Prisma 8 has no TypedSQL: decide whether to build the CLI that ADR 019 describes, or drop it — [TML-4185](https://linear.app/prisma-company/issue/TML-4185)
- SQL builder has no common table expressions (WITH, WITH RECURSIVE) — [TML-4191](https://linear.app/prisma-company/issue/TML-4191)
- SQL builder has no window functions — [TML-4192](https://linear.app/prisma-company/issue/TML-4192)
- SQL builder is missing expressions: NOT of any condition, CAST, BETWEEN, modulo, ANY/ALL comparisons, scalar subqueries, row comparisons — [TML-4193](https://linear.app/prisma-company/issue/TML-4193)
- SQL builder needs more FROM sources: cross join, a subquery as first source, VALUES lists, set-returning functions, USING, NATURAL JOIN — [TML-4194](https://linear.app/prisma-company/issue/TML-4194)
- SQL builder on PostgreSQL has no array functions and no JSON operators or functions — [TML-4195](https://linear.app/prisma-company/issue/TML-4195)
- SQL builder has no grouping sets, CUBE or ROLLUP, and no FILTER (WHERE …) on aggregates — [TML-4196](https://linear.app/prisma-company/issue/TML-4196)
- SQL builder has no math functions (abs, round, floor, ceil and others) — [TML-4197](https://linear.app/prisma-company/issue/TML-4197)
- SQL builder has no FETCH FIRST … WITH TIES and no TABLESAMPLE — [TML-4198](https://linear.app/prisma-company/issue/TML-4198)

## MongoDB

- MongoDB pipeline builder: add the $vectorSearch stage — [TML-2446](https://linear.app/prisma-company/issue/TML-2446)
- Pipeline and raw query result typing — [TML-2249](https://linear.app/prisma-company/issue/TML-2249)
- Transaction or session support for MongoDB data transforms — [TML-2282](https://linear.app/prisma-company/issue/TML-2282)
- MongoDB has no development replica-set setup, so transactions and change streams are unreachable out of the box — [TML-2313](https://linear.app/prisma-company/issue/TML-2313)
- MongoDB ORM row types do not narrow on select, variant or polymorphic include — [TML-3235](https://linear.app/prisma-company/issue/TML-3235)
- MongoDB facade defineContract wrapper collapses inline-model inference — [TML-2633](https://linear.app/prisma-company/issue/TML-2633)
- MongoDB session transactions: driver and session support, and the design — [TML-2875](https://linear.app/prisma-company/issue/TML-2875)
- MongoDB: model document structure explicitly in the storage block — [TML-2961](https://linear.app/prisma-company/issue/TML-2961)
- The MongoDB runtime returns a field as whatever BSON type it holds, even when the contract says another type — [TML-3384](https://linear.app/prisma-company/issue/TML-3384)
- The MongoDB ORM has no whereUnique — [TML-4100](https://linear.app/prisma-company/issue/TML-4100)
- The MongoDB driver interface does not state its wire types, and the mongodb library's types leak into other packages — [TML-4102](https://linear.app/prisma-company/issue/TML-4102)
- MongoDB: results of $group, $unwind and $replaceRoot are not decoded, so ObjectId and Date come back raw — [TML-4104](https://linear.app/prisma-company/issue/TML-4104)
- A MongoDB schema accepts field and collection names MongoDB rejects, such as @map("o.d"), @map("$x") and @@map("system.x") — [TML-4142](https://linear.app/prisma-company/issue/TML-4142)
- MongoDB fields can get no value on create except the current time: no literal @default and no id generators — [TML-4182](https://linear.app/prisma-company/issue/TML-4182)
- The MongoDB ORM has no nested writes, so related documents cannot be created or linked in the same call — [TML-4186](https://linear.app/prisma-company/issue/TML-4186)

## Schema language and contract

- Support compound primary keys in PSL — [TML-2394](https://linear.app/prisma-company/issue/TML-2394)
- contract format deletes a comment written between a block's name and its opening brace — [TML-3258](https://linear.app/prisma-company/issue/TML-3258)
- Split the SQL emitter's index.ts into named modules — [TML-2926](https://linear.app/prisma-company/issue/TML-2926)
- Introduce a typed entity reference (namespace, entity kind, identifier) end to end — [TML-2927](https://linear.app/prisma-company/issue/TML-2927)
- PSL parser: reference-valued type-constructor arguments, for entity-reference checks in the editor — [TML-2978](https://linear.app/prisma-company/issue/TML-2978)
- Generic TypeScript composition for type constructors that take references (repair type.pg.enum) — [TML-2983](https://linear.app/prisma-company/issue/TML-2983)
- PSL rejects @default(null) on nullable columns — [TML-3041](https://linear.app/prisma-company/issue/TML-3041)
- Nullable list columns have no PSL form — [TML-3042](https://linear.app/prisma-company/issue/TML-3042)
- PSL cannot author relations without a foreign key (constraint: false) — [TML-3043](https://linear.app/prisma-company/issue/TML-3043)
- Support database views in the contract — [TML-3269](https://linear.app/prisma-company/issue/TML-3269)
- Support index column options (sort, length, ops) and the remaining index types — [TML-3274](https://linear.app/prisma-company/issue/TML-3274)
- Let a required column say the database supplies its value (@default(dbgenerated()) with no expression) — [TML-3276](https://linear.app/prisma-company/issue/TML-3276)
- Distinguish a JSON null default from SQL NULL in the contract — [TML-3277](https://linear.app/prisma-company/issue/TML-3277)
- The PSL reader keeps enums and value objects in their namespace, with their field type parameters — [TML-3327](https://linear.app/prisma-company/issue/TML-3327)
- Prisma 8 syntax for columns and tables no model maps, and contract print and infer for them — [TML-3469](https://linear.app/prisma-company/issue/TML-3469)
- A SQL contract written in TypeScript cannot declare a value object — [TML-4137](https://linear.app/prisma-company/issue/TML-4137)
- A SQL contract built with no required capabilities, or an empty list, is emitted without any refusal — [TML-4162](https://linear.app/prisma-company/issue/TML-4162)
- Runtime adapters still carry a capabilities member that is always an empty list — [TML-4173](https://linear.app/prisma-company/issue/TML-4173)
- The contract's Source type has a capabilities flag map that nothing reads — [TML-4174](https://linear.app/prisma-company/issue/TML-4174)
- A top-level PSL block written without a name, such as enum {}, is dropped with no error — [TML-4176](https://linear.app/prisma-company/issue/TML-4176)
- The schema's capabilities block can write only prefix.name keys, though a capability key may be any string — [TML-4178](https://linear.app/prisma-company/issue/TML-4178)
- A user who leaves a connection capability out on purpose is warned at every emit and client start, with no way to say it is deliberate — [TML-4179](https://linear.app/prisma-company/issue/TML-4179)
- Language server: guard RemoteConsole writes after the connection is disposed — [TML-3236](https://linear.app/prisma-company/issue/TML-3236)

## Migrations

- Migration planning without the contract, slice 2: extensions and custom types are declared entities — [TML-3030](https://linear.app/prisma-company/issue/TML-3030)
- db update prints the same --allow advice twice, and following it once fails, when one model has two access changes — [TML-3845](https://linear.app/prisma-company/issue/TML-3845)
- Relocate sql-migration.ts into core/migrations/ — [TML-2300](https://linear.app/prisma-company/issue/TML-2300)
- Symmetric SQL post-lowering driver AST and serializer for ops.json — [TML-2491](https://linear.app/prisma-company/issue/TML-2491)
- migration plan --advance <ref>: plan and advance in one step — [TML-2560](https://linear.app/prisma-company/issue/TML-2560)
- Migration system: make brownfield adoption take one or two steps instead of five — [TML-2561](https://linear.app/prisma-company/issue/TML-2561)
- Migration planning without the contract: codec operations go through the one differ, ordered by a dependency graph — [TML-3026](https://linear.app/prisma-company/issue/TML-3026)
- Detect when migration.ts drifts from what was emitted (ADR 192 step 2) — [TML-2316](https://linear.app/prisma-company/issue/TML-2316)
- Strict contract verification breaks two-phase migrate-then-deploy rollouts; needs docs or a compatibility mode — [TML-2367](https://linear.app/prisma-company/issue/TML-2367)
- Migration preflight: sandbox execution and cross-migration consistency — [TML-2551](https://linear.app/prisma-company/issue/TML-2551)
- Migration CLI: residual internal renames — [TML-2552](https://linear.app/prisma-company/issue/TML-2552)
- Finish renaming apply to migrate/run in migration-tools and MigrationApplyStep — [TML-2833](https://linear.app/prisma-company/issue/TML-2833)
- SQLite inline autoincrement: stop passing column options through DdlColumn.type — [TML-2866](https://linear.app/prisma-company/issue/TML-2866)
- PostgreSQL: model CREATE EXTENSION as a first-class entity kind — [TML-2920](https://linear.app/prisma-company/issue/TML-2920)
- SQLite: convert migration operation steps to typed DDL through the adapter — [TML-2921](https://linear.app/prisma-company/issue/TML-2921)
- SQLite: recreate tables through typed DDL, and add CASE WHEN and row-tuple IN to the AST — [TML-2922](https://linear.app/prisma-company/issue/TML-2922)
- Migration planning without the contract, slice 3: plan() reads only two schema IRs — [TML-3031](https://linear.app/prisma-company/issue/TML-3031)
- Identity columns cannot be authored in DDL, so db init creates serial — [TML-3044](https://linear.app/prisma-company/issue/TML-3044)
- Every Postgres db update prints a planner warning about the internal namespace __unbound__ — [TML-3498](https://linear.app/prisma-company/issue/TML-3498)
- db migrate gives generic advice when a placeholder is unfilled or a conversion leaves NULL in a required column — [TML-3563](https://linear.app/prisma-company/issue/TML-3563)
- SQLite plans BigInt to Int without asking, though Int cannot read back values above 2^53 — [TML-3564](https://linear.app/prisma-company/issue/TML-3564)
- --rename A:B --delete A does not say the two flags conflict — [TML-3565](https://linear.app/prisma-company/issue/TML-3565)
- db update warns that a namespace's control policy is "external" but declared "external" — [TML-3621](https://linear.app/prisma-company/issue/TML-3621)
- db update changing a primary key fails with a raw Postgres error when a foreign key in an undeclared schema references it — [TML-3623](https://linear.app/prisma-company/issue/TML-3623)
- db update keeps the old contract snapshot when the storage hash is unchanged, so later statements resolve against stale names — [TML-3720](https://linear.app/prisma-company/issue/TML-3720)
- One step to bring an off-graph database back onto the migration graph — [TML-3743](https://linear.app/prisma-company/issue/TML-3743)
- An unfilled migration is written as a finished empty one, and db migrate tells them apart by reading migration.ts as text — [TML-3838](https://linear.app/prisma-company/issue/TML-3838)
- Renaming a variant with its own table to a non-variant model leaves base-table rows with a discriminator no variant claims — [TML-3906](https://linear.app/prisma-company/issue/TML-3906)
- db verify and migration status advise a command the database's policies refuse — [TML-4002](https://linear.app/prisma-company/issue/TML-4002)
- db update stores the applied contract only when it moves a ref, so a later db update --rename has nothing to compare against — [TML-4022](https://linear.app/prisma-company/issue/TML-4022)
- At 8.0: squash the migrations of Prisma's own tables, still recognise every release candidate's hash, and pin the hashes in a test — [TML-4085](https://linear.app/prisma-company/issue/TML-4085)
- db verify and migration plan ignore a Postgres namespace that holds a native enum but no tables — [TML-4103](https://linear.app/prisma-company/issue/TML-4103)
- Three Postgres migration planner modules import each other in a cycle — [TML-4109](https://linear.app/prisma-company/issue/TML-4109)
- db update reads the migrations directory itself instead of using the contract-space aggregate — [TML-4110](https://linear.app/prisma-company/issue/TML-4110)
- --rename Role.A:Role.V is refused when a new member stores A's old value, though the same change without a statement is planned — [TML-4113](https://linear.app/prisma-company/issue/TML-4113)
- Changing an enum used inside a union, dictionary or self-containing value object is refused with no way to finish the change — [TML-4114](https://linear.app/prisma-company/issue/TML-4114)
- Changing one enum's stored value rewrites a shared variant column that another variant types with a different enum — [TML-4115](https://linear.app/prisma-company/issue/TML-4115)
- db update --dry-run prints an apply command that is refused when the plan has unanswered data-loss questions — [TML-4116](https://linear.app/prisma-company/issue/TML-4116)
- Migration command messages use internal terms a user does not know ("origin contract", "statement", "postchecks", "contract space") — [TML-4117](https://linear.app/prisma-company/issue/TML-4117)
- A refused plan prints one "Run the command again with …" line per flag, and following any one of them is refused again — [TML-4118](https://linear.app/prisma-company/issue/TML-4118)
- Migration questions offer --rename lines that cannot work: a rename the planner refuses, or <new name> when nothing new exists — [TML-4119](https://linear.app/prisma-company/issue/TML-4119)
- A new model or enum member that takes the storage of one removed in the same change silently inherits its rows — [TML-4120](https://linear.app/prisma-company/issue/TML-4120)
- After a SQLite table rebuild, the plan shows a DROP COLUMN that does nothing, and the applied summary is ungrammatical — [TML-4121](https://linear.app/prisma-company/issue/TML-4121)
- Table and column renames that swap, chain or take a freed name are refused instead of planned in order — [TML-4122](https://linear.app/prisma-company/issue/TML-4122)
- The CLI engine answers a data-loss question only with a flag value equal to its subject, so --delete <namespace> is not offered and the ORM CLI re-implements the matching — [TML-4123](https://linear.app/prisma-company/issue/TML-4123)
- PostgreSQL and SQLite: dropping a table that several models store rows in asks about only one of them — [TML-4124](https://linear.app/prisma-company/issue/TML-4124)
- migration plan writes nothing when two models swap identically shaped tables, so their rows are read as the other model's — [TML-4125](https://linear.app/prisma-company/issue/TML-4125)
- MongoDB: a model that moves out of a shared collection starts empty, and its documents stay behind with no question — [TML-4126](https://linear.app/prisma-company/issue/TML-4126)
- No statement can rename a table or column when there is no origin contract, or when the contract does not model it — [TML-4127](https://linear.app/prisma-company/issue/TML-4127)
- MySQL plans a changed @@map or @map as a drop and a create, and refuses every rename statement — [TML-4128](https://linear.app/prisma-company/issue/TML-4128)
- CLI consent errors do not say what went wrong with the flag given: a wrong --confirm token reads as "not provided" — [TML-4129](https://linear.app/prisma-company/issue/TML-4129)
- Decide what a changed @@map or @map plans on a table whose control policy is not "managed" — [TML-4130](https://linear.app/prisma-company/issue/TML-4130)
- MongoDB: a time-series collection cannot be created from a contract, because the plan gives it a validator — [TML-4131](https://linear.app/prisma-company/issue/TML-4131)
- On PostgreSQL and SQLite, changing a value object field's type or renaming a value object is not planned — [TML-4132](https://linear.app/prisma-company/issue/TML-4132)
- On SQLite, deleting a variant's rows fails at apply when another table's foreign key cascades to them — [TML-4133](https://linear.app/prisma-company/issue/TML-4133)
- MongoDB: a base model that loses its discriminator and all its variants stops at the document check, with no question --delete can answer — [TML-4134](https://linear.app/prisma-company/issue/TML-4134)
- MongoDB: --backfill is refused for a required field of a new variant whose documents already exist — [TML-4135](https://linear.app/prisma-company/issue/TML-4135)
- MongoDB: a collMod that sets a validator is skipped when the existing validator has the same $jsonSchema plus an extra predicate — [TML-4138](https://linear.app/prisma-company/issue/TML-4138)
- Remove migration planner fields no planner sets (leaveOut, keepDataEdit, swapsValues) — [TML-4139](https://linear.app/prisma-company/issue/TML-4139)
- MongoDB: a migration filter on ObjectId _id values may be written to ops.json as hex strings and match no document — [TML-4140](https://linear.app/prisma-company/issue/TML-4140)
- SQLite migration operation labels do not quote table and column names, unlike PostgreSQL — [TML-4141](https://linear.app/prisma-company/issue/TML-4141)
- db update and migration plan report only the first --rename or --convert that no longer resolves — [TML-4143](https://linear.app/prisma-company/issue/TML-4143)
- A Postgres dataTransform whose run returns the wrong kind of value fails with an unhelpful TypeError — [TML-4144](https://linear.app/prisma-company/issue/TML-4144)
- A SQLite table rebuild is written into migration.ts as a 40-line recreateTable call, so a --convert placeholder at its end is easy to miss — [TML-4145](https://linear.app/prisma-company/issue/TML-4145)
- On a large Postgres table, planner-written row rewrites and new CHECK constraints hold heavy locks for the whole migration — [TML-4146](https://linear.app/prisma-company/issue/TML-4146)
- The steps printed for an unreadable contract snapshot cannot store it again, because an existing snapshot folder is never rewritten — [TML-4147](https://linear.app/prisma-company/issue/TML-4147)
- The DDL preview of a migration leaves out its UPDATE and INSERT statements, so a SQLite table rebuild reads as if every row is dropped — [TML-4148](https://linear.app/prisma-company/issue/TML-4148)
- Moving or renaming a table that another contract space references by foreign key leaves that space's contract naming the old table — [TML-4149](https://linear.app/prisma-company/issue/TML-4149)
- db update --delete <namespace> with no stored contract snapshot does not say why the flag answers no question — [TML-4150](https://linear.app/prisma-company/issue/TML-4150)
- On SQLite, a column rename followed by a table rebuild in the same migration builds the table's indexes twice — [TML-4151](https://linear.app/prisma-company/issue/TML-4151)
- Two enum members that swap stored values are not noticed, and the rows change meaning — [TML-4152](https://linear.app/prisma-company/issue/TML-4152)
- A hand-written migration whose only operations rewrite stored JSON is refused as having the same source and target — [TML-4153](https://linear.app/prisma-company/issue/TML-4153)
- MongoDB: after --delete of a removed variant, the CLI still asks about each of that variant's removed fields — [TML-4154](https://linear.app/prisma-company/issue/TML-4154)
- MongoDB: a collection that stores several root models has a validator that does not name them, so validator comparison pairs roots by position — [TML-4155](https://linear.app/prisma-company/issue/TML-4155)
- Migration questions and refusals describe the change in database terms instead of the user's models and fields — [TML-4156](https://linear.app/prisma-company/issue/TML-4156)
- On SQLite, db update plans a drop and create for a table whose name differs from the contract's only in case, and the apply fails — [TML-4157](https://linear.app/prisma-company/issue/TML-4157)
- On PostgreSQL a table rename fails when a table the same plan drops holds the name its primary key is renamed to — [TML-4158](https://linear.app/prisma-company/issue/TML-4158)
- Renaming a required value object field gives a different first error by command, and a misleading one with --backfill — [TML-4159](https://linear.app/prisma-company/issue/TML-4159)
- Decide whether a refusal may fill in the only possible rename target, given that migration commands never guess a rename — [TML-4160](https://linear.app/prisma-company/issue/TML-4160)
- A mistyped --delete subject is reported only after planning, as a flag that answers no question — [TML-4161](https://linear.app/prisma-company/issue/TML-4161)
- A database that lacks the contract's capabilities is reported as one more schema difference, and the CLI filters it back out in several places — [TML-4164](https://linear.app/prisma-company/issue/TML-4164)
- Signing does not notice a MySQL project connected to a MariaDB server, or the reverse — [TML-4166](https://linear.app/prisma-company/issue/TML-4166)
- db migrate with nothing to apply keeps the old capability list in the database's signature — [TML-4168](https://linear.app/prisma-company/issue/TML-4168)
- MongoDB signing does not check the server's version or topology against the contract's required capabilities — [TML-4180](https://linear.app/prisma-company/issue/TML-4180)
- Decide whether deleting old migrations is supported: migration check fails on a migration whose ancestor was deleted — [TML-4181](https://linear.app/prisma-company/issue/TML-4181)
- A migration that adds a unique constraint over duplicate rows fails with the bare database error and does not say which values collide — [TML-4189](https://linear.app/prisma-company/issue/TML-4189)
- Migrations cannot run CREATE INDEX CONCURRENTLY, because there is no step outside a transaction — [TML-3293](https://linear.app/prisma-company/issue/TML-3293)
- Enforce the contract's NO ACTION referential action in the foreign-key differ, so db update migrates it and db verify reports drift — [TML-4017](https://linear.app/prisma-company/issue/TML-4017)

## CLI and contract infer

- `contract format` reformats every file the glob matches, including files without `// use prisma-8` that are not part of the contract — [TML-4204](https://linear.app/prisma-company/issue/TML-4204)
- migration status and many CLI error messages print a literal {bin} instead of the command name — [TML-3309](https://linear.app/prisma-company/issue/TML-3309)
- An extension pack states how its entity kind becomes a PSL block, so contract print can write it — [TML-3323](https://linear.app/prisma-company/issue/TML-3323)
- contract print writes a relation to a model in another contract space — [TML-3326](https://linear.app/prisma-company/issue/TML-3326)
- CLI advice prints commands without the --config the user gave, so they fail from another directory — [TML-3575](https://linear.app/prisma-company/issue/TML-3575)
- contract infer and contract print do not work for MongoDB — [TML-3735](https://linear.app/prisma-company/issue/TML-3735)
- prisma orm init does not install every required peer of the target package — [TML-3881](https://linear.app/prisma-company/issue/TML-3881)
- prisma orm init fails under Yarn Plug'n'Play because it cannot find the installed target package — [TML-3940](https://linear.app/prisma-company/issue/TML-3940)
- contract infer turns an enum-like CHECK column into String plus @@check, so the value set is lost — [TML-4098](https://linear.app/prisma-company/issue/TML-4098)
- The CLI and docs say "target package" for the database's facade package, including in two published error codes — [TML-4106](https://linear.app/prisma-company/issue/TML-4106)
- Decide whether to remove peerPackages from the init contribution, which repeats each facade's package.json — [TML-4107](https://linear.app/prisma-company/issue/TML-4107)
- prisma orm init writes the newest PostgreSQL version's capability list, not the list for the server it probes — [TML-4163](https://linear.app/prisma-company/issue/TML-4163)
- contract infer says the family "does not implement the PslContractInferCapable capability", reusing the word for something else — [TML-4165](https://linear.app/prisma-company/issue/TML-4165)
- prisma orm init --probe-db does not report a MySQL, MariaDB or SQLite server that is too old — [TML-4167](https://linear.app/prisma-company/issue/TML-4167)
- contract infer writes no capabilities block, so an inferred schema requires no capabilities — [TML-4177](https://linear.app/prisma-company/issue/TML-4177)
- Running contract infer again overwrites the user's edits instead of merging: decide whether it should merge — [TML-4187](https://linear.app/prisma-company/issue/TML-4187)
- contract infer does not support SQLite — [TML-4190](https://linear.app/prisma-company/issue/TML-4190)
- Keep {bin} out of the remaining --json result data (migration check nextActions, db verify remediation) — [TML-4023](https://linear.app/prisma-company/issue/TML-4023)

## Types and values

- Typing without emit (typeof contract) ignores per-instance codec parameters and value sets — [TML-2960](https://linear.app/prisma-company/issue/TML-2960)
- Zone-less timestamp codecs: revisit how instants are interpreted once a plain date-time type is viable — [TML-3110](https://linear.app/prisma-company/issue/TML-3110)
- Literals written in the schema are not application values: give them their own codec step — [TML-3187](https://linear.app/prisma-company/issue/TML-3187)
- PostgreSQL and SQLite Json columns store a changed value instead of refusing one that is not JSON — [TML-3778](https://linear.app/prisma-company/issue/TML-3778)

## Extensions and codecs

- Better Auth adapter: move what it knows about Postgres and SQLite into one object per database — [TML-3982](https://linear.app/prisma-company/issue/TML-3982)
- Redact cleartext in codec error envelopes and the JSON-Schema validator, gated by trait — [TML-2329](https://linear.app/prisma-company/issue/TML-2329)
- Parameterized codecs for the MongoDB family and target (mongo/vector@1 end to end) — [TML-2442](https://linear.app/prisma-company/issue/TML-2442)
- Skill: author a Prisma Next extension — [TML-2492](https://linear.app/prisma-company/issue/TML-2492)
- PostGIS geometry canonical JSON: decide the SRID representation and provide a database that can host it — [TML-3105](https://linear.app/prisma-company/issue/TML-3105)
- Explicit-codec enum reference failures: align validateParams diagnostics with renderTypedParam — [TML-3114](https://linear.app/prisma-company/issue/TML-3114)
- @prisma/orm-better-auth supports MySQL and MariaDB clients — [TML-3920](https://linear.app/prisma-company/issue/TML-3920)
- @prisma/orm-better-auth implements Better Auth's atomic consumeOne and incrementOne in one statement — [TML-3922](https://linear.app/prisma-company/issue/TML-3922)
- The Better Auth adapter's docs and tests catch up with Better Auth 1.7.28 — [TML-3957](https://linear.app/prisma-company/issue/TML-3957)
- Better Auth adapter: atomic counters, once the ORM can update a column by an expression — [TML-3981](https://linear.app/prisma-company/issue/TML-3981)
- The citext, pgvector, PostGIS and Supabase packs require every PostgreSQL 15 capability instead of the ones they use — [TML-4170](https://linear.app/prisma-company/issue/TML-4170)
- Decide where an extension pack states the database extension version it needs, such as pgvector 0.5 for HNSW indexes — [TML-4175](https://linear.app/prisma-company/issue/TML-4175)
- A codec backed by a network service gets one call per cell, all at once, with no bulk call or concurrency limit — [TML-4202](https://linear.app/prisma-company/issue/TML-4202)
- Outside extension authors cannot use the codec conformance test kit, because it is a private package — [TML-4203](https://linear.app/prisma-company/issue/TML-4203)

## Observability

- No tracing integration replaces Prisma 7's @prisma/instrumentation: ship an OpenTelemetry middleware, or vet and recommend the community one — [TML-4188](https://linear.app/prisma-company/issue/TML-4188)

## Packaging and release

- A published package's aggregate entry re-exports its control-plane entries, so applications bundle control-plane code — [TML-3392](https://linear.app/prisma-company/issue/TML-3392)
- Composer opens a Prisma ORM version bump pull request when the ORM publishes — [TML-3746](https://linear.app/prisma-company/issue/TML-3746)
- When a data-type value made by another copy of the framework is refused, the error says so and names both versions — [TML-3806](https://linear.app/prisma-company/issue/TML-3806)
- What MySQL and MariaDB need before they are more than a proof of concept — [TML-3896](https://linear.app/prisma-company/issue/TML-3896)
- Prisma Composer: applications and examples list the ORM platform packages once the ORM names them as peers — [TML-3939](https://linear.app/prisma-company/issue/TML-3939)
- create-prisma: generated apps list the Prisma platform packages and their required peers — [TML-3956](https://linear.app/prisma-company/issue/TML-3956)
- The development build counter comes from one package's dev tag, so a publish that fails part-way leaves packages on old code — [TML-4105](https://linear.app/prisma-company/issue/TML-4105)
- Decide polymorphism's maturity level for 8.0: GA with PostgreSQL, or an API name that carries the level — [TML-4108](https://linear.app/prisma-company/issue/TML-4108)

## Upgrade from Prisma 7

- The upgrade flow reads each guide from the package it just installed, so corrections to a published guide never reach users — [TML-3942](https://linear.app/prisma-company/issue/TML-3942)
- Update the prisma-mongodb-upgrade skill once MongoDB transactions land — [TML-2975](https://linear.app/prisma-company/issue/TML-2975)
- Add a cuid version 1 generator, if Prisma 7 users need it — [TML-3338](https://linear.app/prisma-company/issue/TML-3338)
- The Prisma 7 reader stores Bytes and DateTime defaults as raw SQL instead of values — [TML-3455](https://linear.app/prisma-company/issue/TML-3455)

## Docs

- The CONFIG.VERSION_MARKER_MISSING documentation tells users to write the config that raises the error — [TML-3259](https://linear.app/prisma-company/issue/TML-3259)
- Document DDL as a target-contributed query-AST kind with an adapter lowering step (ADR and subsystem docs) — [TML-2923](https://linear.app/prisma-company/issue/TML-2923)
- Eleven ADR numbers are used twice in the architecture docs — [TML-3020](https://linear.app/prisma-company/issue/TML-3020)
- Public docs tell extension authors to pin every @prisma/orm-* package at one version and peer on the target — [TML-3747](https://linear.app/prisma-company/issue/TML-3747)
- Prisma 8 docs site: what an application installs, the four maturity levels, and each package's level — [TML-3938](https://linear.app/prisma-company/issue/TML-3938)
- ADRs 027, 068, 105, 106 and the includeMany passages in ADRs 003, 020 and 030 describe things the code does not have — [TML-4171](https://linear.app/prisma-company/issue/TML-4171)
- Seventeen design docs describe a real subject with text that is mostly not true of the code — [TML-4172](https://linear.app/prisma-company/issue/TML-4172)

## Repository and CI

- Investigate the parallel-execution flake in pnpm test:packages — [TML-2402](https://linear.app/prisma-company/issue/TML-2402)
- Turbo cache keys miss transitive AST and type-system dependency changes — [TML-2403](https://linear.app/prisma-company/issue/TML-2403)
- Delete projects/migration-domain-model/ after QA close-out — [TML-2553](https://linear.app/prisma-company/issue/TML-2553)
- Replay fixture chains have no way to regenerate, so old-key snapshots go stale — [TML-3082](https://linear.app/prisma-company/issue/TML-3082)
- telemetry-backend needs a contract hash-advance migration before its next deploy — [TML-3083](https://linear.app/prisma-company/issue/TML-3083)
- The ported Prisma test corpus has no fixtures:check coverage, so its committed contracts go stale silently — [TML-3090](https://linear.app/prisma-company/issue/TML-3090)
- dependency-cruiser sees no imports between @internal packages, because node_modules and dist are excluded — [TML-3178](https://linear.app/prisma-company/issue/TML-3178)
- Port-suite fixture contracts are stale and no check can see it — [TML-3188](https://linear.app/prisma-company/issue/TML-3188)
- pnpm lint:deps does not check imports between packages, so plane boundaries across packages go unchecked — [TML-3658](https://linear.app/prisma-company/issue/TML-3658)
- pnpm lint:deps never checks an import from one workspace package to another — [TML-3700](https://linear.app/prisma-company/issue/TML-3700)
- Finish porting the Prisma 7 and prisma-engines test suites: 4,334 of 6,304 tests are not yet accounted for — [TML-4112](https://linear.app/prisma-company/issue/TML-4112)
- Biome plugins exclude .test.ts but not .test.tsx, .test.mts or .test.cts — [TML-3237](https://linear.app/prisma-company/issue/TML-3237)

## Gotchas

Surprises someone hit while using Prisma 8 from the outside, as a user would: in an example app, an extension, or an upgrade. The [`record-gotcha` skill](../skills-contrib/record-gotcha/SKILL.md) adds them here, with a ticket in the [Prisma 8 gotchas project](https://linear.app/prisma-company/project/pn-gotchas-a6f6f5157a5c/overview) that holds the symptom, cause, workaround and reproduction.

Open:

- The saved migration-graph examples in `examples/prisma-8-demo/fixtures/` are in a contract shape no current reader reads, so applying one to a database fails before any SQL runs; treat them as examples for `migration graph` only — [TML-4004](https://linear.app/prisma-company/issue/TML-4004)
- Prisma 7 releases since 7.10.0 are published without npm provenance, so pnpm with `trustPolicy: no-downgrade` refuses them; this repository exempts `prisma@7.10.0` in `pnpm-workspace.yaml` — [TML-4097](https://linear.app/prisma-company/issue/TML-4097)
- `@prisma/client@7` names `prisma` as a peer dependency, so a project with no `prisma` dev dependency of its own gets Prisma 7's `prisma` installed, and `prisma contract emit` runs Prisma 7. Keep an explicit `prisma` dev dependency for Prisma 8, as the upgrade guide says. No ticket: Prisma 8 cannot change Prisma 7's published peer; the [`prisma7-adoption` example](../examples/prisma7-adoption/README.md) documents it.

Resolved, kept so the history of what users met is not lost:

- `migration plan` planned from an empty database when there was no `db` ref; it now refuses with `MIGRATION.PLAN_ORIGIN_UNKNOWN` while migrations exist, and `db migrate` advances the `db` ref.
- `migration plan --from db` failed with `MIGRATION.NO_TARGET` after a rollback made a cycle; a ref now resolves straight to its contract.
- `DateTime` columns read through a Prisma 7 schema came back as `Temporal` values, which Node 24 does not have; the convenience types now read a JavaScript `Date`.
- Every Prisma 7 command needed `--config prisma7.config.ts` once Prisma 8 owned `prisma.config.ts`; Prisma 7.10.0 finds `prisma7.config.*` first.
- In the PostGIS demo, `db init` failed unless `migration plan` ran first, and its error named a command that does not exist; `contract emit` now writes the extension's files, and the error names it ([TML-2495](https://linear.app/prisma-company/issue/TML-2495)).

## Drive

Changes the Drive process needs. Drive's skills live in [prisma/ignite](https://github.com/prisma/ignite/tree/main/skills/.pilot); this repository's own Drive notes are under [`drive/`](../drive/README.md). The findings recorded during the Drive trial were checked on 2026-12-18: those whose action landed, or that only record what happened, were dropped, and the open ones are below or listed on the trial's synthesis ticket, [TML-2567](https://linear.app/prisma-company/issue/TML-2567).

- Drive trial: synthesise findings and prepare the upstream pull request to ignite — [TML-2567](https://linear.app/prisma-company/issue/TML-2567)
- Validate the post-hoc trace parser against at least three instrumented runs — [TML-2728](https://linear.app/prisma-company/issue/TML-2728)
- Drive judge: correctness, failure-mode and operator-turn prompt sets, calibration and automatic retro — [TML-2736](https://linear.app/prisma-company/issue/TML-2736)
- Drive experiment engine: A/B runs, cross-run dashboard and CI regression check — [TML-2737](https://linear.app/prisma-company/issue/TML-2737)
- Drive failure modes: record that adding a required member to an interface that emitted contract.d.ts literals are checked against breaks every consumer — [TML-4199](https://linear.app/prisma-company/issue/TML-4199)
- Drive grep library: a type-narrowing change must count type tests and hand-written fixture types that write contract literals — [TML-4200](https://linear.app/prisma-company/issue/TML-4200)
- Drive sizing: a brief that adds a mechanism every family declares into under-counts its files by about half — [TML-4201](https://linear.app/prisma-company/issue/TML-4201)
