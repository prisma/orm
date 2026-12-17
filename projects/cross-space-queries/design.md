# Queries that reach other contract spaces

Status: design, not built. Building it is planned for after 8.0. The one change it needs before 8.0 is in [What must change before 8.0](#what-must-change-before-80).

## At a glance

The Supabase extension owns the table `auth.users`. Today an application can point a foreign key at it, but cannot query it through its own client. With this design, Supabase exports the table, the application imports it, and the application queries it like its own:

```prisma
// In the Supabase extension's contract source
namespace auth {
  model AuthUser {
    id    Uuid   @id
    email String?
    @@map("users")
    @@export(access: Read)
  }
}
```

```prisma
// In the application's contract source
import supabase { auth.AuthUser }

namespace public {
  model Profile {
    id     Uuid   @id @default(uuid())
    userId Uuid   @unique
    user   supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
  }
}
```

```ts
const profiles = await db.orm.public.Profile.include('user').all();
// profiles[0].user.email is typed string | null

const users = await db.orm.supabase.auth.AuthUser.where({ email: 'a@example.com' }).all();

await db.transaction(async (tx) => {
  await tx.orm.public.Profile.create({ userId, username: 'ada' });
  const user = await tx.orm.supabase.auth.AuthUser.find({ where: { id: userId } });
});

db.orm.supabase.auth.Session; // compile error: Supabase does not export it, or the application did not import it
await db.orm.supabase.auth.AuthUser.create({ id }); // compile error: exported for reading only
```

## The scenarios

The feature serves two kinds of application.

**An application that uses an extension's tables.** A Supabase application keeps `public.profiles`, with a foreign key to `auth.users`, which the Supabase extension owns. A typical page lists profiles with each user's email and last sign-in time. Today that is two queries on two clients, the second on the admin-only client the Supabase extension provides (`db.asServiceRole().supabase`, [ADR 237](../../docs/architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)), joined by hand in JavaScript, with no transaction across them.

**An application built from modules that each own their tables.** In a NestJS application each feature module can own a contract space: its contract, its migrations and its signature row. The root module composes them. `examples/multi-extension-monorepo` has this shape today, with an `audit` module and a `feature-flags` module. Such an application needs to query a module's tables, follow relations between modules, and write to several modules in one transaction. Today each module's tables need a client of their own, and no transaction spans two clients.

Libraries such as Better Auth are not a scenario: their tables are models in the application's own contract ([ADR 328](../../docs/architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)).

## What exists today

- **Contract spaces** ([ADR 212](../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). Each owner of tables has its own contract, migrations and signature row. Spaces meet only in the database. The migration system plans, applies and verifies every space, and needs all of them, because they share one database. No two spaces may own the same storage element; the aggregate loader refuses that (`contract-space-aggregate-loader.ts`). Nothing checks model names across spaces: two spaces may each have a model `public.User` over different tables.
- **Foreign keys and relations into another space** ([ADR 226](../../docs/architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)). PSL writes `supabase:auth.AuthUser`. `contract.json` records the target space on the relation (`to.space`) and on the foreign key (`spaceId`); both are left out when absent. The ADR made such relations deliberately impossible to follow and deferred querying across spaces as "a separate, unstarted design". This is that design.
- **How such a relation is typed.** The emitter writes it as `never` in `contract.d.ts` (`emitter/src/domain-type-generation.ts`), and the ORM's `RelationNames` drops relations typed `never` (`sql-orm-client/src/types.ts`), so `include('user')` does not compile. A contract written in TypeScript and passed to the client without emitting does not do this: see [What must change before 8.0](#what-must-change-before-80).
- **Composition is declared as extensions.** `prisma.config.ts` lists `extensions: [audit, featureFlags]`, and an extension's control descriptor carries its `contractSpace`. The same list is what a cross-space foreign key resolves against. It fits a published extension, and fits a module of the application badly: the module is not an extension.
- **The runtime holds one contract.** The execution context is built from one contract. A query plan carries that contract's storage hash, and the runtime refuses a plan with another hash (`PLAN.HASH_MISMATCH`, `sql-family-adapter.ts`). The client checks only the application space's signature row (`APP_SPACE_ID` in the Postgres adapter). Runtime extension descriptors carry no contract space.
- **The Supabase secondary root** builds a second execution context and runtime over the Supabase contract on the same driver, with signature checks off (`packages/3-extensions/supabase/src/runtime/supabase.ts`).
- **Names on the client** ([ADR 342](../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)). `db` holds only names we choose; `db.orm`, `db.sql` and `db.enums` hold only names from the contract. On PostgreSQL the surface is qualified by namespace; on SQLite and MongoDB it is flat ([ADR 238](../../docs/architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).

## The design

Three things are kept apart, because different parties own them:

| Concern | Who decides | Where it is declared |
| --- | --- | --- |
| **Composition**: which spaces share the database, for the migration system | The application | `prisma.config.ts` |
| **Export**: which of a space's tables and views other spaces may query, and whether they may write | The space's owner | The owner's contract source |
| **Import**: which exported elements this application's queries reach | The application | The application's contract source |

The goal of export and import is narrow. It is not authorization. It is that the application author cannot write a query against a table or view its owner did not export, or the application did not import. Where a database has its own access control (grants, roles, row-level security), that still decides who may read what. Prisma does not replace it, and many databases have none.

### 1. Composition lists contract spaces

`prisma.config.ts` gains `spaces`, a list of contract spaces from any source:

```ts
// the ORM part of prisma.config.ts
export default defineConfig({
  contract: './src/contract.prisma',
  extensions: [supabase],
  spaces: ['./modules/audit', './modules/feature-flags'],
});
```

- A string is a folder with the contract-space package layout of ADR 212: its own `prisma.config.ts`, contract source and `migrations/`. That is how a module of the application declares its space.
- A space can also come from a package, as a value the package exports.
- An extension whose descriptor carries a `contractSpace` brings it in through `extensions` as today, and is not listed again in `spaces`.

The set of spaces the migration system uses is the application's space, every space in `spaces`, and every space an extension brings. A space id appears once; two sources with one id are refused when the config is loaded. Listing a module's control descriptor under `extensions`, as the monorepo example does today, keeps working.

`spaces` composes for the migration system only. It does not make anything queryable.

### 2. A space's owner exports tables and views

The owner marks each table or view that other spaces may query, and says whether they may write to it:

```prisma
model AuditEntry {
  id     Uuid   @id
  action String
  @@export(access: ReadWrite)
}
```

```ts
const AuditEntry = model('AuditEntry', { fields: { ... } }).export({ access: 'readWrite' });
```

- `access` is required and is `Read` or `ReadWrite`. There is no default, so the owner states it on purpose.
- An unmarked table or view is private: no other space can query it.
- The mark is on the storage element. A model is exported when its table is; the variants of a polymorphic model go with the table they share. This covers the SQL builder, which works on tables, and the ORM, which works on models, by one mark.
- Which kinds of storage entity can be exported is the family's decision: tables and views in the SQL family, collections in the MongoDB family. The Prisma contract space (`_prisma`) exports nothing.

The marks are written to a new section of the owner's `contract.json`, `exports`, a list of storage coordinates with their access:

```json
"exports": [
  { "coordinate": { "plane": "storage", "namespaceId": "audit", "entityKind": "table", "entityName": "audit_entry" }, "access": "readWrite" }
]
```

`exports` sits outside `storage`, and no hash covers it. An export says nothing about what the database holds. If it were in `storage`, exporting a table would change the space's storage hash, and the owner would have to write and apply a migration that changes nothing in the database.

Unmarked means private, and not public, for one reason above all. When the feature ships, every space written before it has no marks. If unmarked meant public, all their tables would become queryable that day, and an owner who later marked one private would break every application that had started using it. With unmarked meaning private, a space's surface only ever grows by its owner's choice, and the owner can change its private tables in any release.

### 3. The application imports what it queries

The application names, in its own contract source, the exported elements its queries reach:

```prisma
import supabase { auth.AuthUser }
import audit
```

```ts
defineContract({
  imports: { supabase: [AuthUser], audit: 'all' },
  models: { Profile },
});
```

- `import <space>` imports everything the space exports; `import <space> { … }` imports the models listed. An application can narrow what a space exports, never widen it.
- The space must be composed. An import of a space that is not composed, or of an element the space does not export, is refused when the contract is emitted, with the space and the element named.
- Imports are not passed on. If module A imports from module B, an application that imports A does not see B's tables.
- A space other than the application's may import too: a module may import another module's exports. Dependency cycles are refused, as ADR 226 already refuses them.
- Importing a model and pointing a foreign key at it are separate. A foreign key into another space does not need an import, as today. An import does not need a foreign key.

When the contract is emitted, the imported elements are copied into a new section of the application's `contract.json`, `imports`, keyed by space id. Each entry holds:

- the space's storage hash at the time of emitting;
- each imported model, in the domain plane, with its fields and its relations to other imported models of the same space;
- each imported table or view, in the storage plane;
- the storage entities those reference and that the client needs to read and write the rows: storage types, value sets, value objects;
- each element's access, `read` or `readWrite`.

Nothing private is copied. No hash of the application covers `imports`, for the same reason as `exports`: the application's storage hash identifies the tables the application owns, and importing another space's table changes none of them.

We copy the imported elements, and do not refer to the other space's files, for four reasons:

- The application keeps one self-contained contract. `contract.json` and `contract.d.ts` are everything the client needs ([ADR 007](../../docs/architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)), and the repository holds everything needed to run ([ADR 212](../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)).
- Client construction does not change. `postgres({ contract, url })` reads the imports from the contract.
- Enforcement is by absence. A private element is not in the application's contract, so there is no name to write, no type to check against and no table for the runtime to find. Nothing else has to enforce the goal.
- The types come from the one emitted `contract.d.ts`, so following a relation from `Profile` to `AuthUser` is typed by the same file that types `Profile`.

The copy can become stale: when the Supabase extension is upgraded, its exported `auth.users` may gain a column, and the application's copy has not. Emitting refreshes the copy. CI emits and fails when the committed files change ([ADR 008](../../docs/architecture%20docs/adrs/ADR%20008%20-%20Dev%20Auto%20Emit%20CI%20Explicit%20Emit.md)), so a stale copy is caught before deploy. At run time the client compares each imported space's recorded storage hash with that space's signature row in the database, and warns on a mismatch (see section 6). A stale copy is one case of the stale `contract.json` problem in stream 6 row 16 of the GA plan, and is detected by whatever that row builds.

### 4. Where imported models appear on the client

Imported elements sit under the space id, in `db.orm`, `db.sql` and `db.enums`:

```ts
db.orm.supabase.auth.AuthUser   // PostgreSQL: space, namespace, model
db.sql.supabase.auth.users      // PostgreSQL: space, namespace, table
db.orm.audit.AuditEntry         // SQLite and MongoDB: space, model
```

The space id is a name from the application's contract, because the application wrote the import, so it may stand in `db.orm` under ADR 342. Two cases need a rule:

- **An import id that equals one of the application's namespace names**, or, on a target with one namespace, one of its model names, is refused when the contract is emitted. The application renames the import: `import supabase as sb { auth.AuthUser }` puts it at `db.orm.sb.auth.AuthUser`. The rename is local to the application's contract.
- **A namespace or model the application adds later with the same name as an import** is refused the same way, at the same point. Both names are the application's to choose, so the application resolves it.

We do not merge imported models into the application's own namespaces (`db.orm.auth.AuthUser` beside `db.orm.public.Profile`). Nothing stops two spaces from both having a model `public.User` over different tables, so a merged surface would have two models with one name, and an extension that later exported a model with a name the application uses would stop the application emitting. Qualifying by space keeps every name unambiguous and shows the reader which space owns the table.

ADR 238 gives a flat surface only on a target with one namespace, and imports do not change which surface a facade gives. On such a target the application's own models stay flat, and imported ones sit under their space id.

### 5. Relations into imported models can be followed

A relation from an application model to an imported model is emitted as an ordinary relation in `contract.d.ts`, typed with the imported model. `include`, relation filters (`where: { user: { email: … } }`) and selecting through the relation work as for the application's own relations.

- A relation to a model that is not imported, or not exported, stays `never`, as in 8.0, and cannot be followed. Its foreign key still works.
- Relations go one way. The owner of `AuthUser` does not know the application exists, so `AuthUser` has no relation back to `Profile`, and the application cannot declare one on a model it does not own.
- Nested writes through a relation follow the target's access. `Profile.create({ user: { create: … } })` into an element imported for reading only does not compile, and is refused at run time.
- Relations between two imported models of the same space are copied with them, so `AuthUser.include('identities')` works when both are exported and imported.

### 6. One contract, one runtime

The client builds one execution context from the application's contract, imports included, and runs one runtime.

- **Transactions** span the application's tables and imported tables with no extra work: they share the connection.
- **Plans** carry the application's storage hash, and the runtime's existing check accepts them. A statement that joins `public.profile` and `auth.users` is one plan. This holds today: nothing in the runtime refuses a table because another space owns it.
- **Writes** to an element imported for reading only are refused at the query lanes before a statement is built, with an error naming the element and its access. The types already refuse them; this covers code that bypasses the types.
- **Codecs** for imported columns come from the stack, as for the application's own columns. An imported column whose codec no package in the stack provides is refused when the client is created, naming the codec and the space.
- **Signature checks.** At connect, the client reads the signature row of each imported space, as it reads the application's, and compares it with the storage hash recorded at import. A mismatch, a missing row or an unreadable row is a warning, never a stop, as the compatibility policy requires for the application's own row. The Postgres adapter reads only the `app` row today; it learns to read a row by space id.
- **Cascades.** The ORM works out which rows a delete or update changes through referential actions (`statement-graph/changed-by.ts`). It matches a foreign key's target by namespace and table and ignores its space. With imports, a delete of an imported row can cascade into the application's tables, so the match must include the space. (It is harmless today only because no space can own a table another space owns.)
- **Middleware** sees imported tables as ordinary storage coordinates. Storage coordinates are unique across spaces in one database, so cache keys and invalidation need no change.

### 7. Access control the extension adds

Export and import decide what may be written in a query. A space's owner can narrow the client further where its database's access control calls for it. The Supabase extension already builds a client per role (`asAnon()`, `asUser(jwt)`, `asServiceRole()`), and today puts `.supabase` on the `service_role` client only, because only that role holds grants on `auth`. With this design, Supabase exports `auth.users` and `storage.objects`, and its role-bound client types leave `db.orm.supabase` off the roles that cannot read them, as they leave `.supabase` off today. That is the extension's business, built on its own client types. The core adds no notion of roles.

The secondary root `db.asServiceRole().supabase` keeps working. It becomes redundant once Supabase exports, and can be deprecated in the release that ships this, and removed in Prisma 9.

### 8. Commands

- `contract emit` writes `imports` into the application's contract and `exports` into an owner's.
- `contract print` writes `import` lines and `@@export` attributes, so a contract round-trips. It also needs the foreign key into another space that it refuses today (TML-3326).
- `contract infer` is unchanged. An introspected database does not say which tables another space exports.
- The migration system is unchanged. Imports create nothing in the database, and the application's planner already leaves alone what another space owns.
- `db sign` and `db verify` are unchanged for the application's own space. Its storage hash does not move when imports change.
- The snapshot store keys a contract by its storage hash ([ADR 240](../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). Two contracts that differ only in their imports share a key, exactly as two contracts that differ only in their domain models do today, so imports add no new case there.

### 9. MongoDB

The contract design is family-neutral: export marks collections, and imports copy collections and their models. The MongoDB family has no contract-space wiring at all today (ADR 212), so the MongoDB half of this is built when MongoDB gets contract spaces, not before.

## What the framework must gain

[`never-change-the-framework-domain`](../../.agents/rules/never-change-the-framework-domain.mdc) says a design that adds to `packages/1-framework` is almost certainly wrong, and must be raised with Will. This one adds to it, in these places:

- **The contract's root** (`0-foundation/contract`): the `exports` and `imports` sections, their types and their validation; and `canonicalization.ts`, which builds the root from a fixed list of keys.
- **The emitter** (`3-tooling/emitter`): typing imports in `contract.d.ts`, and typing a relation into an imported model as a relation, not `never`.
- **PSL** (`2-authoring/psl-parser`): the `import` top-level declaration and the `as` rename. (`@@export` is an attribute, and its specification can live in the families.)
- **The config** (`1-core/framework-components`): `spaces`.

Why we think the rule's concern does not apply here: contract spaces are already a framework concept. `ContractSpace` is defined in `framework-components`, and `CrossReference.space` in the contract package. Export and import are relations between spaces, and every family, including one we do not support yet, would mean the same by them: a space offers some of its storage elements to other spaces, and another space names which it uses. Neither says anything about rows, documents or columns. The contract's root and its canonicalization belong to the framework, so there is no family-level place a root section could go: a family owns only `storage`, and `storage` is covered by the storage hash, which is exactly where these sections must not go. The parts that are family-specific stay in the families: which entity kinds can be exported, how imported storage elements are typed and queried, and the runtime work in section 6.

## What must change before 8.0

From 8.0.0, an application must upgrade to any later 8.x with no change to its code, its generated files or its database (`projects/ga-compatibility/spec.md` on the branch `ga-compatibility`). Each part of this design is checked against that:

| Part | What an 8.0 application has | Effect of adding it in a later 8.x |
| --- | --- | --- |
| `exports`, `imports` in `contract.json` | Neither section | None. They appear only in contracts that use them, and no hash covers them. |
| Storage hash | Covers `storage` only | Unchanged for every contract, with or without the feature. |
| A relation into another space | `never` in emitted `contract.d.ts`; `include` does not compile | Stays `never` until the application imports the model and emits again; then `include` compiles and works. That turns a compile error into working code. |
| `db.orm`, `db.sql`, `db.enums` | Keyed by the application's namespaces or models | Import ids are new keys, present only for imports the application writes, and checked against the application's own names at emit. |
| Client construction | `postgres({ contract, url })` | Unchanged. |
| `PostgresClient<Contract>` | Two type parameters | Unchanged; imports are part of `Contract`. |
| `prisma.config.ts` | `extensions` composes spaces | `spaces` is a new key; `extensions` keeps working. |
| Signature checks | The `app` row only | Also imported spaces' rows; warnings only. |
| PSL and the TypeScript builder | No `import`, no `@@export` | New syntax; every 8.0 source keeps its meaning. |

One limit applies in the other direction. Every level of the SQL contract's schema refuses keys it does not know (`'+': 'reject'` in `validators.ts`), so an 8.0 release cannot read a contract with `exports` or `imports`. The compatibility policy does not promise that an earlier release reads what a later one wrote, so this is allowed. Its effect: an extension that starts exporting raises the lowest Prisma version it supports, as any extension does when it uses a new feature.

### The change needed before 8.0

A contract written in TypeScript and passed to the client without emitting (`postgres<typeof contract>({ contract })`) types a relation into another space as the general `ContractRelation`, not `never` (`BuiltRelation` in `packages/2-sql-family/2-authoring/contract-ts/src/contract-types.ts`). Checked on 2026-12-17 with a type check and one run against a mocked driver:

- `db.orm.public.Profile.include('user')` compiles, and `user` gets a type that means nothing.
- At run time the call throws `Model "AuthUser" has no field "id" the contract names`, with no error code, before any SQL is sent.

In this design, such a relation is `never` until its model is imported. If the builder keeps the loose type through 8.0, then building this design changes the type of code that compiles in 8.0. That code cannot have worked, so the policy would count the change as fixing a defect, but it is cleaner and cheap to remove the question: before 8.0, the builder types a relation into another space as `never`, as the emitter does, with a type test for both ways of using a contract. Separately, the run-time error should carry a code.

Nothing else in this design needs a change before 8.0.

## Alternatives considered

- **Merge imported models into the application's namespaces** (`db.orm.auth.AuthUser`). Rejected: model names are not unique across spaces, so a merged surface can have two models with one name, and an extension's new export could stop an application emitting. Section 4 has the detail.
- **Refer to the other space's contract files instead of copying.** The client would load several contracts, its construction would change, the runtime would check the files against each other, and `contract.d.ts` would import types from the pinned copies under `migrations/`. Rejected: more parts to keep in step, for no gain the copy does not give.
- **Everything composed is queryable.** Rejected: an extension's internal tables (pgvector's space, CipherStash's configuration tables) would become part of the application's typed surface, and the extension could no longer change them in a minor release.
- **The application alone decides, with no export by the owner.** Rejected for the same reason: the owner could never keep a table private.
- **Unmarked tables are public.** Rejected: see section 2. Marking a table private later would break applications.
- **Export marks in `storage`.** Rejected: an export would change the storage hash and force a migration that changes nothing.
- **Authorization in Prisma**, a rule set saying which roles may reach which tables. Rejected: the database decides access where it can, a second rule set could disagree with it, and many databases have no roles. An extension can still narrow its own client's types, as Supabase does.
- **A separate client per space**, the Supabase secondary root generalised. Rejected as the general answer: no transactions across spaces and no relations between them, which the module scenario needs. It stays as Supabase's existing surface.
- **Keep composing through `extensions` only.** Rejected: a module of the application is not an extension, and making it pretend to be one (a hand-written control descriptor) is the ceremony the NestJS scenario cannot accept.

## Related

- [ADR 212 — Contract spaces](../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)
- [ADR 226 — Cross-contract foreign-key references](../../docs/architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md), whose deferred "navigable cross-space relations" this designs
- [ADR 237 — Supabase-internal access is a `service_role`-only secondary root](../../docs/architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)
- [ADR 238 — Always-qualified builder surface](../../docs/architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)
- [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)
- TML-3326: `contract print` writes a relation into another contract space
- GA plan, stream 6: row 13 (this research) and row 16 (a stale `contract.json`)
