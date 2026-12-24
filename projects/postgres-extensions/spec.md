# Postgres extensions: complete pgvector and PostGIS, add the most used contrib modules, and give third-party authors a starter

## Problem

An application on Postgres usually relies on a few extensions. Prisma users have asked for them for years. The most-voted requests in `prisma/orm` (👍 counts on 2026-12-21) are:

- PostGIS: #2789 (669) and #1798 (384)
- pgvector: #18442 (242)
- unaccent: #6428 (136)
- pg_trgm: #7986 (128)
- citext: its installs (#5068, 126 votes, asks for case-insensitive sorting, which is related but not the same)
- ltree: #2568 (52)

Prisma 8 has packages for three of these, and two of them are thin:

- **pgvector** has the `vector(n)` type and cosine distance only. It has no other distance, no functions and no way to declare an HNSW or IVFFlat index. An application can store embeddings but cannot index them.
- **PostGIS** has `geometry` in 2D and seven functions. It has no geometry subtypes such as `geometry(Point, 4326)`, no 3D coordinates and no nearest-neighbour ordering. Its only tests against a real database are in an example app that CI never runs.
- **citext** is complete. It is published in `@prisma/orm-postgres-contrib`, which prisma.io/extensions does not list, so a user searching for citext finds a community package instead.

The other extensions users ask for have no package. A user can still reach them through raw SQL, but loses typed values, typed operations and checked indexes.

Outside Prisma, authors have started publishing their own extensions (`prisma-orm-extension-citext`, `prisma-orm-extension-typed-json` and others are listed at prisma.io/extensions). They have no template, no test harness and no agent guidance; the docs tell them to copy a Prisma package, which imports internal code they cannot use.

The research behind this spec is in `wip/extensions-research/` (not committed): which hosts offer each extension, measured installs, and the issue counts.

## Outcome

- An application can use pgvector, PostGIS and the contrib modules below from the contract, the SQL query builder and the ORM client: typed values, typed operations, and indexes declared in the contract and created by migrations. This holds on every host checked (Prisma Postgres, Supabase, Neon, AWS RDS, Google Cloud SQL, Azure), with Azure needing each extension allow-listed first; PostGIS is not offered on Prisma Postgres. Two limits remain: PostGIS columns with a subtype, such as `geometry(Point, 4326)`, are not typed (a column's type text takes integer placeholders only, a SQL family limit), and an index on `unaccent(...)` serves only a raw-SQL query fragment, because the contract cannot declare the immutable wrapper function.
- A Prisma 7 project that already uses these extensions keeps its columns and rows on the Prisma 7 contract source, with no typed access to them; it gets typed access by moving its contract to Prisma 8's own schema with `contract infer`. Each README says what happens to an index made by hand on the way: `migration plan` and `db verify` leave it alone, and `db update` drops it.
- A developer outside Prisma can start from a template, have an agent build an extension for another Postgres extension, test it against a real database, publish it to npm and list it at prisma.io/extensions.

How we will know:

- Each package has the surface its section lists and is tested against a real Postgres with the extension installed.
- Once the packages are released on npm, Will lists them through the extension submission page at prisma.io/extensions, which tests that page with real extensions, and the matching `prisma/orm` issues get a reply with the package and a working example. Both wait for the release and for Will.
- Later signals, not checked by this project: npm downloads of `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis` and `@prisma/orm-postgres-contrib`, and the first extension built from the template by someone outside Prisma and listed at prisma.io/extensions.

## Boundary

The project changes no behaviour of the framework, the SQL family or the Postgres target. Work there needs much more care than extension work, so where an extension needs it, the extension ships without that part and the gap is recorded as follow-up work.

It changes:

- the packages under `packages/3-extensions/` (pgvector, postgis, citext and the new ones), and `@prisma/orm-postgres-contrib`;
- list entries that wiring a package or an operation needs and that change no behaviour:
  - `architecture.config.json`;
  - `packages/0-shared/publish-surface/src/shells.ts` (and `levels.ts` if a package's level is set there);
  - the Prisma 7 extension map in `packages/3-targets/postgres/1-target/src/core/prisma7-binding.ts`;
  - `ourExtensionOperationNames` in `packages/2-sql-family/1-core/operations/src/sql-operations.ts`, for operations merged before 8.0 (see "Before or after 8.0");
- repository tests under `test/integration/` and the examples that use these packages;
- the Postgres service image of the shared `test-packages` CI job, switched to `postgis/postgis:15-3.5` so PostGIS tests run in the job that blocks merges (raised with Will in this spec; chosen over a separate job in S3);
- docs: package READMEs, the `prisma-8` skill, ADRs 105, 116, 222, 248 and 313, documentation files inside shared packages where they describe behaviour this project relies on (the CLI README's `db verify` section, the Postgres facade README's Prisma 7 error row), and in `prisma/web` the extension directory entries and the pgvector and PostGIS docs pages;
- a new repository for the starter template.

## Design

### Every package follows the existing pattern

Each extension is an internal package `@internal/extension-<name>` under `packages/3-extensions/`, shaped like citext and pgvector: data types and codecs, a PSL and TypeScript type constructor, query operations ([ADR 206](../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md)), index types ([ADR 210](../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)), aggregates and collection methods ([ADR 272](../../docs/architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)) as each needs. `docs/reference/codec-authoring-guide.md` is the guide.

The application declares each Postgres extension in its own contract (`extension pg_trgm {}`), and the planner creates it. A package declares none ([ADR 312](../../docs/architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)). Each README says which extension to declare, that Azure needs it allow-listed in `azure.extensions` first, and that the extension's schema must be on the connection's search path ([ADR 321](../../docs/architecture%20docs/adrs/ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma's%20schema.md)).

Operations appear as a method on a field (`p.title.similarity(q)`) and as `fns.similarity(...)` in the SQL query builder and in ORM `where` and `orderBy` callbacks ([ADR 270](../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md)).

### What a package cannot do without a shared change

Three limits of the extension interface shape the design. Each is recorded as follow-up work, not worked around.

- **One package gives one operation name to one codec, or to one trait set.** A package's operations are a record keyed by name, each with one `self` (`packages/1-framework/1-core/operations/src/index.ts:29`), and the traits are a closed set of five. So pgvector cannot offer `l2Distance` on `vector` and also on `halfvec`, and PostGIS cannot offer `stDistance` on `geometry` and also on `geography`. Names that differ per type (`halfvecL2Distance`) would be promised for the whole major version, so we do not use them.
- **An operation that returns a list gives a result the ORM cannot use as a list.** Since prisma/orm#31564 an operation's result is a field of its codec, with that codec's methods, but a list result gets the methods of a single element: `p.attributes.hstoreKeys().eq(['a'])` compiles and then fails in PostgreSQL. hstore is the first package with such operations (`hstoreKeys`, `hstoreValues`); its README says to compare them through `fns`. The fix belongs to the ORM client.
- **An operation on a list field applies to every list field**, because a list element's traits are not checked at run time, and it is reachable only through `fns`.

### Names

- Every operation in a package we add takes the module's name as a prefix: `trgmSimilarity`, `unaccent`, `fuzzyLevenshtein`, `pgcryptoDigest`, `hstoreGet`, `cubeDistance`; PostGIS uses `st`, after its `ST_` functions (`stContains`). Until 2026-12-22 only operations on a trait, a list or no type took one, but Serhii pointed out that PostGIS then claimed plain words such as `equals` (beside the built-in `eq`), `length` and `contains` on geometry fields, which read as built-ins. pgvector and ltree, which were already in the 8.0 list, keep their names, which already name their own domain (`cosineDistance`, `isAncestorOf`). Without the prefix, a package would claim a plain name on every text field and keep the Postgres target from ever adding that name for text, and two such packages composed together would make `fns.<name>` ambiguous ([ADR 342](../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md), [ADR 214](../../docs/architecture%20docs/adrs/ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md)). The template tells third-party authors the same.
- Identifiers that are public or are written into contracts follow citext: pack id and directory are the Postgres extension's name (`pg_trgm`, `ltree`), the entrypoint group is `/<name>/*` of `@prisma/orm-postgres-contrib`, codec ids are `pg/<type>@1` and data type ids `<extension>/<type>`.
- The names in this spec are proposals. They are settled once, as one table for all packages, checked against the registry's clash rules before the second contrib slice starts, and kept in the plan; a slice that needs to change one says so in its pull request. Prefixes follow the module's name in camel case, shortened only where the plan's table says so (`trgm`, `fuzzy`).

### Before or after 8.0

The packages are generally available at `8.0.0-rc.29`. Each slice is built so that it is correct whichever side of 8.0 it merges on:

- Nothing changes an existing public signature or output type. pgvector's `_nearest` gains its new options additively.
- Every new pack gets its entry in `ourExtensionOperationNames`, which a test requires for each directory under `packages/3-extensions/`. An operation added to pgvector or PostGIS before 8.0 goes on their lists; one added after 8.0 does not, so it gives way to an extension that already uses the name (ADR 342).

### Where each package is published

By the extension's tier, as [ADR 313](../../docs/architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md) decides:

| Extension | Tier | Published as |
| --- | --- | --- |
| pgvector, PostGIS | third party | their existing `@prisma/orm-extension-pgvector` and `@prisma/orm-extension-postgis` |
| pg_trgm, unaccent, fuzzystrmatch, ltree, pgcrypto, hstore, cube | trusted contrib | new entrypoint groups of `@prisma/orm-postgres-contrib`, beside `/citext` |
| btree_gin, btree_gist | trusted contrib | no package: docs and a test, see below |

earthdistance, the one untrusted module on the agreed list, is deferred: it would need a new public package for three functions, with a peer dependency on cube's codec, and PostGIS already covers distance on the Earth wherever PostGIS is offered.

### Indexes that need an operator class

HNSW and IVFFlat indexes on a vector, and trigram indexes must name an operator class, such as `vector_cosine_ops`. An index column cannot carry one, and adding that changes the SQL family. An expression index can, because its expression is the whole element list between the parentheses of `CREATE INDEX` (`packages/3-targets/postgres/1-target/src/core/ddl/nodes.ts:337`):

```prisma
model Post {
  id        Int           @id
  embedding Embedding1536

  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16", ef_construction: "64" }, name: "post_embedding")
}
```

pgvector registers the `hnsw` and `ivfflat` index types with validators for their options that refuse unknown keys. [ADR 210](../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md) says a type with numeric options documents that PSL cannot write them, because PSL index options accept strings only. We depart from that: the validators accept a number written as a string in PSL as well as a number in TypeScript, because the alternative leaves PSL users with no way to declare a vector index. The hashes agree, since options hash as `String(value)`.

What the READMEs teach about this form:

- Use `name:`. The `map:` form never matches the database, because Postgres stores an operator class on a plain column and introspection drops it.
- `db verify` checks an expression index by its name, its type, its options and whether it is unique, but not the expression or `where` body. A change in the contract changes the name and the planner rebuilds the index; a change made by hand in the database is not detected. The GA release coordinator agreed on 2026-12-21 that this stands for 8.0, and that comparing expression bodies must not be added after 8.0. The `db verify` docs gain this statement.
- Renaming the column means editing the expression by hand.
- It is the current form. A structured per-column operator class is planned (GA plan, stream 6, row 31), and will ship with upgrade instructions from this form.

Two related gaps are follow-up work in the Postgres target, reported to the GA coordinator on 2026-12-21 and recorded in the GA plan (stream 6, row 32: may ship in 8.x only if `db verify` keeps accepting contracts `contract infer` already wrote): `contract infer` on an existing database writes such an index without its operator class, so the contract cannot rebuild it on a new database; and `@@index([embedding], type: "hnsw")` passes contract validation and fails only when applied.

### pgvector

- **Distances on `vector`:** `l2Distance` (`<->`), `negativeInnerProduct` (`<#>`, for ordering), `innerProduct`, `l1Distance` (`<+>`), beside the existing `cosineDistance` and `cosineSimilarity`.
- **Half precision:** each distance and `_nearest` take an option `{ precision: 'half' }` that casts both sides to `halfvec(n)`, so a `vector` column can be indexed at half precision (`expression: sql`("embedding"::halfvec(1536)) halfvec_cosine_ops``) and searched through that index. Shipped in #31549.
- **Functions on `vector`:** `vectorDims`, `vectorNorm`, `l2Normalize`, `subvector`, `binaryQuantize`; aggregates `avg` and `sum`.
- **Indexes:** `hnsw` (options `m`, `ef_construction`) and `ivfflat` (option `lists`), as above.
- **Nearest:** `<field>_nearest(vector, maxDistance?)` keeps working; the second argument also accepts `{ distance, maxDistance }`, with `distance` one of `'cosine'` (the default), `'l2'`, `'innerProduct'` or `'l1'`.
- **`halfvec` and `sparsevec` columns are follow-up work.** A column of either type is useful only if the distances accept it, and that needs one operation name on several codecs. The same holds for Hamming and Jaccard distances on `bit`.

### PostGIS

- **Subtypes such as `geometry(Point, 4326)` are follow-up work.** A data type's column text can hold only integer placeholders (`packages/2-sql-family/1-core/contract/src/sql-data-type.ts`), so a subtype name cannot reach the DDL without a SQL-family change: a placeholder that takes one of a fixed set of names. Found by S3's implementer on 2026-12-21.
- **Functions on `geometry`:** constructors (`stMakePoint`, `stMakeEnvelope`) and conversions (`stSetSrid`, `stTransform`), measures (`stArea`, `stLength`, `stPerimeter`), distance in metres on `geometry` (`stDistanceMeters`, `stDwithinMeters`, which cast both sides to `geography` inside the SQL, with the README showing the matching index on `("location"::geography)`), predicates (`stCovers`, `stCoveredBy`, `stTouches`, `stCrosses`, `stOverlaps`, `stDisjoint`, `stEquals`), processing (`stBuffer`, `stCentroid`), and aggregates (`stExtent`, which keeps the column's SRID, `stUnion`, `stCollect`). `stDistance` lowers to the KNN operator `<->`, which gives the same values as `ST_Distance` and lets an index serve the ordering. The plan lists the final set, favouring what application queries use.
- **Nearest:** `<field>_nearest(point, { maxDistance })`, ordered by the KNN operator `<->`, as pgvector's is. On a `geometry` column that is the distance in the column's units, so degrees for SRID 4326; the README says so where it first shows `_nearest`.
- **Indexes:** GiST, SP-GiST and BRIN with their default operator classes already work through the Postgres target's index types; the README shows them.
- **Tests:** PGlite has no PostGIS, so the package gains integration tests against a `postgis/postgis` Postgres 15 server, run by the shared `test-packages` CI job with its image switched to `postgis/postgis:15-3.5`, which fail rather than skip when the database is missing in CI.
- **`geography` columns are follow-up work.** A `geography` column's value is its operations, and they need the same names as the geometry ones on a second codec. `stDistanceMeters` and `stDwithinMeters` cover the main need, distance in metres, on `geometry` columns meanwhile.
- **3D coordinates and GeometryCollection are follow-up work.** They widen the published value types (`Position` is `readonly [number, number]`), which breaks users' code after 8.0, and a three-number position cannot tell XYZ from XYM. The codec keeps refusing them with a clear error.

### Contrib modules

In delivery order, highest demand first. pgvector, PostGIS, citext, pg_trgm, unaccent, fuzzystrmatch and ltree ship in 8.0; pgcrypto, hstore and cube in 8.1.

| Extension | Types | Operations | Indexes |
| --- | --- | --- | --- |
| pg_trgm | none | on text fields: `trgmSimilarity`, `trgmWordSimilarity`, `trgmStrictWordSimilarity`, the predicates `trgmSimilar` (`%`), `trgmWordSimilar` (`<%`), `trgmStrictWordSimilar` (`<<%`), and the matching distances | GIN and GiST expression indexes with `gin_trgm_ops` or `gist_trgm_ops`; they also speed up `ilike` |
| unaccent | none | `unaccent` on text fields, returning text; used as `fns.ilike(fns.unaccent(p.name), pattern)` | an index on `unaccent(...)` needs an immutable wrapper function, which the contract cannot declare: the user creates the function with raw SQL (by hand before `db init`, or as a `rawSql` step in a planned migration), and the trigram index over it is declared in the contract, so Prisma manages it (S6's implementer found that an index created by hand is dropped by the next `db update`) |
| fuzzystrmatch | none | on text fields: `fuzzyLevenshtein`, `fuzzyLevenshteinLessEqual`, `fuzzySoundex`, `fuzzyDifference`, `fuzzyMetaphone`, `fuzzyDmetaphone`, `fuzzyDmetaphoneAlt` | none |
| ltree | `ltree`, plus `lquery` and `ltxtquery` as argument types | `isAncestorOf` (`@>`), `isDescendantOf` (`<@`), `matchesLquery` (`~`), `matchesLtxtquery` (`@`), `nlevel`, `subpath`, `subltree`, `lca` | GiST with the default operator class |
| pgcrypto | none | `pgcryptoDigest`, `pgcryptoHmac`, `pgcryptoCrypt`, `pgcryptoGenSalt`, `pgcryptoPgpSymEncrypt`, `pgcryptoPgpSymDecrypt`, `pgcryptoGenRandomBytes`; usable in queries and `update`; `create`, `createAll`, `insert` and `upsert` take values only, and the README shows the two-step workaround | none |
| hstore | `hstore`, as `Record<string, string \| null>` | `hstoreGet` (`->`), `hstoreHasKey` (`?`), `hstoreHasAllKeys` (`?&`), `hstoreHasAnyKeys` (`?\|`), `hstoreContains` (`@>`), `hstoreContainedIn` (`<@`), `hstoreKeys`, `hstoreValues`, `hstoreToJsonb` | GIN and GiST with the default operator classes |
| cube | `cube` | `cubeDistance` (`<->`), `cubeContains`, `cubeContainedIn`, `cubeOverlaps`, `cubeDim`, `cubeLlCoord`, `cubeUrCoord` | GiST with the default operator class |

**btree_gin and btree_gist get no package.** They add operator classes that let GIN and GiST index ordinary columns, and no type or function. The Postgres target's `gin` and `gist` index types already accept any column (`packages/3-targets/postgres/1-target/src/core/index-types.ts`), so an application declares the extension and writes `@@index([tenantId, tags], type: "gin")`. The project adds a docs section and an integration test for each.

### Prisma 7 projects

Prisma 7 had no native type for ltree, hstore or cube: those columns are `Unsupported("ltree")` in a Prisma 7 schema. Reading them as the new types would change the SQL family's Prisma 7 source, which the Boundary rules out. The Prisma 7 extension map is read only to map a Prisma 7 native type to a package, so it gains no entries for these packages; a Prisma 7 schema that lists one of these extensions already declares it in the contract. Each README says how to replace the `Unsupported(...)` field with the package's type when the project moves its contract to Prisma 8's own schema. The Prisma 7 source refuses `ops:` on an index (`packages/2-sql-family/2-authoring/contract-prisma7/src/indexes.ts:186`); each README says how to rewrite such an index as an expression index, and lifting the refusal joins the per-column operator class follow-up. (Lifted on 2026-12-24, TML-3274: the contract holds an operator class per column, and the Prisma 7 source reads `ops:` into it. Authoring syntax and `contract infer` are still follow-up work, TML-4417.)

### A starter template for third-party extension authors

What exists today:

- The directory at [prisma.io/extensions](https://www.prisma.io/extensions) lists extensions from `official.json` and `community.json` under `packages/ui/src/data/extensions/` in `prisma/web`. Its submit page takes a form, or offers a prompt for a coding agent that writes the entry and opens the pull request (`apps/site/src/lib/extensions/agent-prompt.ts`).
- The docs section "Publish your own" (`apps/docs/content/docs/orm/extensions/index.mdx` in `prisma/web`) gives the naming rule ([ADR 308](../../docs/architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)) and the two entrypoints, and says to copy a Prisma package. It has no template and no test guidance.
- [`prisma/orm-extension-paradedb`](https://github.com/prisma/orm-extension-paradedb) is built outside this repository on published entrypoints only, with its own CI, database tests and examples. It is the closest thing to a template.

The packages in this repository import `@internal/*` packages; a third-party extension can import only published `@prisma/*` entrypoints ([ADR 345](../../docs/architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package's%20names.md)). So the template is the same shape rebuilt on the published surface.

**When.** After pgvector's indexes, one contrib package with a type (ltree) and one with operations only (pg_trgm) exist. Together they cover every kind of contribution. The first step is to check, against each published package's `api.txt`, that every `@internal/*` name those packages import is published; the expected gap is test support.

**What it contains:**

1. **A template repository**, from which an author creates their own, holding one small working extension: one data type with a codec, one type constructor, one operation and one index type. Its `package.json` follows ADR 308 (name `prisma-orm-<name>`, keyword `prisma-orm-extension`, the `control` and `runtime` entrypoints), and its peer ranges follow [ADR 330](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)'s convention for packages maintained elsewhere: a caret on Prisma's GA packages, a tilde on anything below GA. It teaches only GA names.
2. **A test harness** that checks an extension in the order a user meets it: the codec round-trips values against a real Postgres with the extension installed; the contract emits; `migration plan` and `db migrate` create the columns and indexes and a second plan is empty; `contract infer` writes the type back; each operation returns the right rows from the SQL query builder and the ORM client. The database runs in Docker locally and as a service container in CI, or in PGlite when the extension loads there. Whether these checks are files in the template or a published test kit is decided at extraction: a test kit is a new public package, so it needs a reason beyond convenience.
3. **Agent instructions**: an `AGENTS.md` and a skill that take an agent from "support Postgres extension X" to a published, listed package. They cover:
   - which contribution each feature needs (type and codec, type constructor, operation, aggregate, index type, collection method), and the limits above;
   - the rules: the application declares the Postgres extension and the package declares none; packages declare no capabilities; the naming rule above, the reserved names, and index types that must be access methods;
   - that a package which installs objects of its own, such as functions, ships a contract space with migrations (ADR 312, as CipherStash did);
   - running the harness;
   - the README's required sections;
   - versioning and peer ranges (ADR 330), and keeping the extension working across Prisma releases with the published upgrade skills when the `next` CI job fails;
   - publishing to npm with provenance, and listing at prisma.io/extensions with the submit page's agent prompt and its requirements (keyword, `tldr` and `description` lengths, a setup example).
4. **CI** in the template: lint, typecheck, unit tests, database tests, and a job against the newest development build of Prisma 8 (the dist-tag the repository publishes on every merge to `main`, not `next`, which moves only at a release), so an author learns of a breaking change before it is released.
5. **Docs**: "Publish your own" in `prisma/web` points at the template.
6. **A licence** that lets authors license their extension as they choose, such as MIT-0, chosen at extraction.

The template is for extensions that live outside this repository: third-party Postgres extensions, other databases, middleware. A trusted contrib module belongs in `@prisma/orm-postgres-contrib` (ADR 313), so an outside contributor adds one through a pull request to this repository, with the `contrib-pr` skill and the existing packages as the pattern; the template's `AGENTS.md` says so.

**How it is checked.** The template is agent guidance, so it is checked as such: a fresh agent with only the template builds an extension for a third-party Postgres extension we have not built, such as `pg_hashids` or `pg_uuidv7` (both load in PGlite), and reports where it got stuck, guessed or was told something impossible. Each of those is fixed before the template is announced. Then ParadeDB's repository is moved onto the template, which shows it fits a real extension, and the community authors already listed at prisma.io/extensions are invited to try it before it is announced. Inviting them is outward-facing, so it waits for Will.

### Documentation

- Each package's README: the extension to declare (with the Azure and search-path notes), the types, every operation with an example in the ORM client, the indexes with their exact syntax and the notes above, how to move from a Prisma 7 schema, and what the package does not cover.
- Where an index needs an operator class, the README also says:
  - the operator class must match the distance or operator the query uses, or Postgres does not use the index;
  - in the expression, the column is the database column name, quoted;
  - PSL options are written as strings;
  - the index's name gains a hash suffix;
  - how to adopt an existing index, which `contract infer` writes without its operator class, and that moving it to the expression form rebuilds it once.
- `@prisma/orm-postgres-contrib` publishes only its build, so npm shows only its own README. That README carries a section for each module, with the same content as the module's internal README, so a user on npm sees every module.
- The pgcrypto README warns that keys and passwords passed as query parameters can appear in query logs and middleware.
- The `prisma-8` skill's extension section and the `@prisma/orm-postgres-contrib` README list the new packages.
- In `prisma/web`: an `official.json` entry and docs catalog row for each new contrib module and for citext; `using-extensions.mdx` (new distances, `_nearest`'s options, the HNSW index) and `postgis.mdx` (metres, `_nearest`) updated; ParadeDB's stale `official.json` entry fixed or removed in the same change. Pages that contradict the new behaviour are corrected in the same change: `advanced-postgresql.mdx` (says a pack declares its extension, and uses hstore as an extension no pack covers), `using-extensions.mdx` and `postgis.mdx` (say not to declare `extension vector {}`, which changed in #31495), `coming-from-prisma-orm-7.mdx` (maps `extensions = [pg_trgm]` to an extension block only) and `psl-syntax.mdx` (does not document index `options:`). Listing details: the directory's slug `citext` is taken by a community package and the registry refuses a slug in both lists, so Prisma's citext needs another slug and the community author is contacted first (outward-facing, so Will decides); slugs have no underscores (`pg-trgm`). All of this waits for the release, as the Outcome says.
- ADR 313's last consequence, which says a contrib package declares its own extension, is corrected to say the application declares it, as ADR 312 decided. ADR 105 and ADR 116, which describe a `createVectorIndex` migration operation that does not exist, get a note pointing at the expression-index form.

## Non-goals

- **Any change in behaviour of the framework, the SQL family or the Postgres target.** That includes per-column operator classes, one operation name on several codecs, checking list element traits, and keeping operator classes in introspection: each is follow-up work.
- **PostGIS `geography` columns, and pgvector `halfvec`, `sparsevec` and `bit` columns**, which need one name on several codecs.
- **PostGIS 3D coordinates and GeometryCollection**, which widen published value types.
- **PostGIS geometry subtypes**, which need a SQL-family change to data type texts.
- **PostGIS `geometry[]` list columns**, which fail today because PostGIS separates array elements with a colon and the Postgres target writes commas: a Postgres target fix, found by S3.
- **earthdistance**, deferred as above.
- **intarray**, cut while it was being built. Installing it stops a normal GIN index from serving `@>` and `&&` on every `Int[]` column, and the ORM client's types refuse its operations. Postgres's built-in array operators cover most of what it offers.
- **Exclusion constraints and range types**, btree_gist's main use; they need SQL-family work.
- **Partitioning (pg_partman) and TimescaleDB.** Both need the contract to model partitioned tables, and Prisma Postgres offers neither.
- **pg_search (ParadeDB).** Its package is built in its own repository.
- **Full-text search on `tsvector`.** It is core Postgres, and the Postgres target already supports it.
- **Session settings**: `hnsw.ef_search`, `hnsw.iterative_scan`, `ivfflat.probes`, `pg_trgm.similarity_threshold`. The README shows the raw SQL to run in a transaction.
- **PostGIS raster and topology.**
- **uuid-ossp.** Postgres 15, the minimum version, has `gen_random_uuid()` built in, and existing `uuid_generate_v4()` defaults already work as `sql` defaults.
- **Declaring the `unaccent` wrapper function in the contract.** A contract cannot declare a function, so the user creates it with raw SQL (see the unaccent row).
- **pg_cron, pg_stat_statements, pgmq.** Operational tools with nothing for the data model.

## Requirements and acceptance criteria

1. Each new type round-trips through its codec against a real database with the extension installed: write, read back, compare. Covered by a codec conformance integration test per type, as citext's.
2. Each operation's SQL is pinned by a unit test, and each package has at least one integration test that checks operation results against a real database.
3. Each operation is reachable where the design says (field method, `fns`, or both), shown by type tests and at least one ORM integration test per package.
4. Each index type and each documented index form is created by `migration plan` and `db migrate` against a real database, and a second plan from the same contract is empty.
5. A contract that uses a package's type without declaring the extension fails at the first `CREATE TABLE`, inside the apply's transaction, which rolls back; one test per new type.
6. `contract infer` on a database that uses each new type writes the type constructor, and the result emits, as citext's `contract-infer.test.ts` does.
7. pgvector's `_nearest` accepts each distance and uses an HNSW index of the matching operator class, shown with `EXPLAIN` in an integration test; its existing calls compile and behave as before.
8. PostGIS integration tests run in CI against a `postgis/postgis` container and fail, not skip, when the database is missing in CI.
9. A test per package pins what a Prisma 7 schema that lists the extension produces: the extension declared in the contract. For pgvector, an integration test starts from a Prisma 7 database with rows, an `Unsupported("vector(3)")` column and an HNSW index made by raw SQL, and moves it to the Prisma 8 schema through `contract infer` and "Adopting an existing index": the rows stay, no index is dropped without the plan saying so, and `_nearest` uses the index (`EXPLAIN`).
10. Every package's README has the sections listed under Documentation, and each code example in it is copied from a test that runs.
11. After the npm release, and when Will decides: each package is listed at prisma.io/extensions and in the docs catalog, and the pgvector and PostGIS docs pages show the new surface.
12. The starter template's CI passes on its example extension using published Prisma packages only, and a fresh agent given only the template builds, tests and prepares for publishing an extension for a contrib module this project did not build; every place it got stuck is fixed.
13. No source file under `packages/1-framework`, `packages/2-sql-family` or `packages/3-targets` changes, except the list entries the Boundary section names; documentation files there change only as the Boundary section names. `pnpm lint:deps` passes.

## Constraints

- Postgres 15 is the minimum version ([ADR 248](../../docs/architecture%20docs/adrs/ADR%20248%20-%20PostgreSQL%20floor%20lowered%20to%2015.md)).
- Packages declare no capabilities and no Postgres extensions (ADR 312, [ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).
- Publishing follows ADR 313 and [ADR 242](../../docs/architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md). New operations ship at the level of the package they join, as citext did, so they have plain names, not `preview_` ones (ADR 330).
- Locally, run only the tests a slice touches; CI runs the suites.

## Assumptions

- **Riskiest: an expression index with an operator class works end to end for a type a package registers** (`hnsw`): the contract builds, the planner renders `USING hnsw ("embedding" vector_cosine_ops) WITH (m = '16')`, the migration applies, and a second plan is empty. The architect reviewer traced the code path and found it sound; the first slice proves it against a database. If it fails, the index parts come back to Will.
- Every contrib module above loads in the PGlite build the tests use (`@prisma/dev`), as PGlite's docs say.
- The Postgres target has codecs for the argument and result types these operations need (`bytea` for pgcrypto, `float8`, `text`).
- A package can contribute aggregates, as the architect reviewer found.
- The published `@prisma/*` entrypoints are enough to build the template's example extension. ParadeDB suggests so, and the template's first step checks it. If something is missing, that is a change to what a Prisma package publishes, which comes back to Will.

## Open questions

- **Where the template repository lives and what it is called.** Proposal: `prisma/orm-extension-template`, marked as a GitHub template repository. Creating a public repository is outward-facing, so Will decides before it is created.
