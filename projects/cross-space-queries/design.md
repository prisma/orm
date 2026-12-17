# Queries that reach other contract spaces

Status: design, not built. Building it is planned for after 8.0. Three small changes are needed before 8.0 so that it can be added in an 8.x release; they are in [What must change before 8.0](#what-must-change-before-80).

## At a glance

The Supabase extension owns the table `auth.users`. Today an application can point a foreign key at it but cannot query it with its own client. With this design, Supabase exposes the model over that table, the application uses it, and the application queries it like its own:

```prisma
// The Supabase extension's contract source
namespace auth {
  model AuthUser {
    id    Uuid    @id
    email String?
    @@map("users")
    @@expose(access: Read)
  }
}
```

```prisma
// The application's contract source
use supabase { auth.AuthUser }

namespace public {
  model Profile {
    id     Uuid   @id @onCreate(uuid())
    userId Uuid   @unique
    user   supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
  }
}
```

```ts
const profiles = await db.orm.public.Profile.include('user').all();
// each profile's user.email is typed string | null

const user = await db.orm.supabase.auth.AuthUser.where({ email: 'a@example.com' }).first();

await db.transaction(async (tx) => {
  const profile = await tx.orm.public.Profile.create({ userId });
  const owner = await tx.orm.supabase.auth.AuthUser.where({ id: profile.userId }).first();
});

db.orm.supabase.auth.Session;                      // compile error: not exposed, or not used
await db.orm.supabase.auth.AuthUser.create({ id }); // compile error: exposed for reading only
```

A NestJS application built from modules works the same way. The application registers each module's contract when it creates its client, and each module's own code queries through a client typed by the module's contract, over the one connection and transaction the application shares:

```ts
// The root module
const db = postgres({ contract, url, spaces: { audit: auditContract, flags: flagsContract } });

// In the audit module's service
await db.transaction(async (tx) => {
  await tx.orm.public.Order.create({ ... });
  await tx.space('audit').orm.audit.AuditEntry.create({ action: 'order.created' });
});
```

## The scenarios

**An application that uses an extension's tables.** A Supabase application keeps `public.profiles`, with a foreign key to `auth.users`, which the Supabase extension owns. A typical page lists profiles with each user's email and last sign-in time. Today that takes two queries on two clients, the second on the admin-only client the Supabase extension provides (`db.asServiceRole().supabase`, [ADR 237](../../docs/architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)), joined by hand, with no transaction across them. On Supabase only the `service_role` database role can read `auth`; section 9 says what that means for the other roles.

**An application built from modules that each own their tables.** In a NestJS application each feature module can own a contract space, and the root module composes them. `examples/multi-extension-monorepo` has this shape today, with an `audit` module and a `feature-flags` module. A module's code queries its own tables and some tables of other modules, the root queries some of every module's tables, relations run between modules, and a request may write to several modules in one transaction. Today each module's tables need a client of their own, no transaction spans two clients, and a relation between modules cannot be followed.

Libraries such as Better Auth are not a scenario: their tables are models in the application's own contract ([ADR 328](../../docs/architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)).

## What exists today

- **Contract spaces** ([ADR 212](../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). Each owner of tables has its own contract, migrations and signature row. Spaces meet only in the database, and "there is no merged contract on disk". The migration system plans, applies and verifies every space and needs all of them, because they share one database. A space's id matches `[a-z][a-z0-9_-]{0,63}` (`migration/src/space-layout.ts`). No two spaces may own the same storage element (`migration/src/aggregate/check-integrity.ts`, reported by the CLI's aggregate loader). Nothing checks model names across spaces: two spaces may each have a model `public.User` over different tables.
- **Composition is declared as extensions.** The config's `extensions` (`packages/1-framework/1-core/config/src/config-types.ts`) lists extension descriptors; one whose control descriptor carries a `contractSpace` brings its space. The aggregate the migration system works on, ADR 212's rule that the signature rows equal "`app` plus every entry in `extensions`", the pinned copies under `migrations/<space-id>/`, and the resolution of a PSL type such as `supabase:auth.AuthUser` (`composedExtensionContracts`) are all built on that list. A module of the application has to be written as an extension, with a hand-written control descriptor, to take part.
- **Spaces are applied in a fixed order**: other spaces alphabetically by id, the application's last (`migration/src/aggregate/loader.ts` sorts the pinned folders, `aggregate.ts` puts the application last). Extension packs may declare dependencies on each other, and the control stack loads them in dependency order and refuses a missing dependency or a cycle (`buildExtensionLoadOrder` in `framework-components/src/control/control-stack.ts`), but the migration aggregate does not use that order. Nothing reads a space's foreign keys to order the apply. The reference documentation does not state the apply order; the Migration System and MongoDB Family subsystem documents do.
- **Contract hashes** ([ADR 332](../../docs/architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). A contract has three hashes, the storage, profile and execution hashes, each over one section, by rules that do not change within a major.
- **The signature row.** The runner writes a space's signature row only when it applied something to that space or signed it (`postgres/1-target/src/core/migrations/runner.ts`). An 8.0 runtime reads the row by naming its columns, so a later column does not disturb it.
- **Foreign keys and relations into another space** ([ADR 226](../../docs/architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)). `contract.json` records the target space on the relation (`to.space`) and on the foreign key (`spaceId`); both are left out when absent. ADR 226 made such relations impossible to follow, and deferred querying across spaces as "a separate, unstarted design". This is that design.
- **How such a relation is typed and run.** The emitter types it as `never` in `contract.d.ts` (`emitter/src/domain-type-generation.ts`), and the ORM's `RelationNames` drops relations typed `never` (`sql-orm-client/src/types.ts`), so `include('user')` does not compile. A contract written in TypeScript and passed to the client without emitting types it loosely instead, so there `include('user')` compiles. At run time the ORM resolves the relation's target from `to.namespace` and `to.model` and ignores `to.space` (`sql-orm-client/src/collection-contract.ts`). If the application has no model of that name, following the relation throws an error with no code; if it has one, it silently reads the application's table. The ORM builds a model's whole relation map for every query on the model (`resolveModelRelations`), so a query that does not follow the relation, such as `Profile.all()`, works today. See [What must change before 8.0](#what-must-change-before-80).
- **The runtime holds one contract.** The execution context is built from one contract, and the runtime uses that contract to validate plans, lower them, prepare statements, encode and decode values, give middleware its context and check the signature (`sql-runtime.ts`). A query plan carries that contract's storage hash, and the runtime refuses a plan with another (`PLAN.HASH_MISMATCH`, `sql-family-adapter.ts`). The storage hash does not identify a contract: contracts that differ only in their domain models share one ([ADR 240](../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)). The runtime reads one signature row through `ContractSignatureReader.readSignature(queryable)`, an interface every SQL target implements, which takes no space; each SQL adapter passes the application's space id.
- **The Supabase secondary root** builds a second execution context and runtime over the Supabase contract on the same driver, with signature checks off (`packages/3-extensions/supabase/src/runtime/supabase.ts`).
- **Names on the client** ([ADR 342](../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)). `db` holds only names we choose; `db.orm`, `db.sql` and `db.enums` hold only names from the contract. On PostgreSQL the surface is qualified by namespace; on SQLite and MongoDB it is flat ([ADR 238](../../docs/architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).
- **PSL names.** The parser reserves the top-level keywords `model`, `namespace`, `type`, `types` and `capabilities` (`psl-parser/src/parse.ts`). An extension may register a top-level block or a model attribute under any other name.
- **Stored files carry a format version** ([ADR 331](../../docs/architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)). A reader refuses a version it does not know, and a field its version does not define. A writer writes the oldest version that can hold the data.

## The design

Three concerns are kept apart, because different parties own them:

| Concern | Who decides | Where it is declared |
| --- | --- | --- |
| **Composition**: which spaces share the database, for the migration system | The application | `prisma.config.ts` |
| **Exposure**: which of a space's models other spaces may query, and whether they may write | The space's owner | The owner's contract source |
| **Use**: which exposed models a contract's queries reach | Each contract that queries them | That contract's source |

The goal of exposure and use is narrow. It is not authorization. It is that the author of a typed query, through the ORM or the SQL builder, cannot write one against a model its owner did not expose or the querying contract did not use. Raw SQL is outside the goal, as it is outside every other check the typed surfaces make. Where a database has its own access control (grants, roles, row-level security), that still decides who may read what; Prisma does not replace it, and many databases have none.

The words: an owner **exposes** a model; a contract **uses** a space. We do not use "import" and "export", because those already mean ES module imports beside which these declarations sit, the `src/exports/` folder of a contract-space package, the emitter's type imports, and very likely a future PSL statement that includes another schema file.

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

- A string is a folder with the contract-space package layout of ADR 212: its own `prisma.config.ts`, contract source, emitted `contract.json` and `migrations/`. The folder's config names its space id (`space: 'audit'`), because the id names the space's signature row and folder and must not change when the folder moves. A contract that exposes or uses records its own space id at the root of `contract.json`, as `space`; a contract that does neither is written exactly as before, with no `space`.
- A package can provide a space as a value, as an extension's descriptor does today.
- An extension whose descriptor carries a `contractSpace` brings it in through `extensions`, and is not listed again.
- A folder space's own config may compose further spaces. They join the application's composition. A space id is composed once; two different spaces with one id are refused when the config is loaded (`CONFIG.SPACE_ID_CONFLICT`).

The config loader turns every source into one list of `(space id, contract space)`. The aggregate loader, the verifier, the planners and contract-source resolution (`composedExtensionContracts`, renamed `composedSpaceContracts`) take that list and no longer know where a space came from. ADR 212's rule becomes "the signature rows equal the application's space plus every composed space", and its orphan checks are defined against composed spaces.

A folder space is pinned under the application's `migrations/<space-id>/` like a packaged one, so every project has one layout and an application deployed from its own folder alone still carries every space's migrations, which is what ADR 212 requires of apply and verify. Its owner emits and plans it with its own config (`prisma contract emit --config modules/audit/prisma.config.ts`), and the application's `contract emit` and `migration plan` refresh the pinned copy from the folder, as they do from a package. Deploys never refresh it: `db migrate` and the other database commands apply what was committed and reviewed.

`extensions` keeps composing the spaces of extensions, and a module written as an extension keeps working.

**Apply order follows foreign keys and storage types.** A space depends on another when one of its foreign keys points into a table the other owns, or one of its columns has a storage type the other creates, such as CipherStash's `eql_v2_encrypted`, which is why ADR 212 applies the application last today. Uses are not dependencies: they create nothing in the database, and two modules may well use each other's models. Spaces are applied in an order that puts every space after the spaces it depends on. Where several spaces could go next, the one that comes first in today's order goes first: other spaces alphabetically by id, the application's own space after them. A cycle of foreign keys is refused when the aggregate is loaded (`MIGRATION.SPACE_DEPENDENCY_CYCLE`), naming the spaces in it.

This is the earliest order, by today's rule, that respects every foreign key. So whenever today's order already respects them, which it must for the project to migrate at all on an empty database, the order is the same. It changes only where today's order would create a table before the table its foreign key points into, which fails today. It also lets the application's own space come before a module whose foreign key points into the application's tables, which today's rule cannot do.

The application's own space may expose models like any other, so a module can use the application's `User`. An extension cannot, because a published package cannot name a particular application's contract.

### 2. A space's owner exposes models

The owner marks each model that other spaces may query, and says whether they may write to it:

```prisma
model AuditEntry {
  id     Uuid   @id @onCreate(uuid())
  action String
  @@expose(access: ReadWrite)
}
```

```ts
const AuditEntry = model('AuditEntry', { fields: { ... } }).expose({ access: 'readWrite' });
```

- `access` is required and is `Read` or `ReadWrite`. There is no default, so the owner states it on purpose.
- An unmarked model is private: no other space can query it.
- The mark is on the model, the unit both the ORM and PSL work in. The SQL builder sees the table of each exposed model. A table no model maps cannot be exposed; Prisma 8 has no such tables yet.
- In a polymorphic hierarchy the mark goes on the base model and covers every variant, with all their tables. A mark on a variant alone is refused when the owner emits (`CONTRACT.EXPOSE_VARIANT`).
- The kinds of model a family can expose are the family's decision. The Prisma contract space (`_prisma`) exposes nothing.

The owner's emitted `contract.json` gains a section `exposes`. It holds the space's id, and exactly what a user of the space receives: each exposed model with access, and the closure section 3 describes, in the shape of a contract's two planes. It also holds an **exposure hash** over that content, computed by the same canonical rules as the storage hash. `exposes` is the only part of an owner's contract a user ever reads: emitting a use copies from it, and the owner's package publishes it, not its whole contract (section 3).

The exposure hash is a fourth contract hash. ADR 332 allows three, each over one section, by rules frozen within a major; it is amended to add the exposure hash, over `exposes`, by the storage hash's rules, frozen from the release that introduces it.

`exposes` is outside `storage`, and the storage hash does not cover it. Control policy ([ADR 224](../../docs/architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) is the nearest precedent for an owner's mark on an element, and it lives inside `storage`, because it changes what migrations do to the database. Exposure changes nothing in the database. If it were in `storage`, exposing a model would change the space's storage hash, and the owner would have to plan and apply a migration that does nothing.

**Unmarked means private.** When the feature ships, every space written before it has no marks. If unmarked meant exposed, all their models would become queryable that day, and an owner who later made one private would break the applications that had started to query it. With unmarked meaning private, a space's queryable surface grows only by its owner's choice.

**Exposure is the owner's public interface.** Exposing a model, adding a column to an exposed table, or widening `Read` to `ReadWrite` is a minor change for the owner's package. Removing an exposure, narrowing access, or removing, renaming or retyping a column of an exposed table is a breaking change for it. Two checks report such a change. The reliable one is on the user's side: a contract's next emit refuses a use of a model the owner no longer exposes, and warns of narrowed access (section 3). The owner's side is advisory: when the owner emits, it compares the new `exposes` with the one in the `contract.json` it is replacing, and reports each breaking change to an exposed model, naming it (`CONTRACT.EXPOSURE_NARROWED`). Because the comparison is with the previous file, the warning appears on the emit that makes the change and not after; an exposure-only change moves no migration, so there is no later committed baseline to compare with. The owner decides what version its package gets.

Private does not mean unreferenced. A foreign key from another space may still point at a private table, as ADR 226 allows: a foreign key is a constraint the database keeps, not a query. The canonical Supabase case, a profile's foreign key to `auth.users`, works with or without exposure. So an owner can change a private table's columns freely only where no other space's foreign key points at them; where one does, the database refuses the change when the owner's migration runs, as it would for any referenced column. We considered requiring a foreign key's target to be exposed, and rejected it: it would make every existing cross-space foreign key depend on this feature, and it would add nothing the database does not already enforce.

### 3. A contract uses spaces

A contract names, in its own source, the spaces whose exposed models its queries reach:

```prisma
use supabase { auth.AuthUser }
use audit
use feature-flags as flags
```

```ts
import { contract as supabase, AuthUser } from '@prisma/orm-extension-supabase/contract';
import { contract as audit } from '../modules/audit/src/contract';

defineContract({
  uses: { supabase: use(supabase, [AuthUser]), audit: use(audit) },
  models: { Profile },
});
```

- `use <space>` uses every model the space exposes, now and after the owner exposes more. `use <space> { … }` uses the models listed. A contract can narrow what a space exposes, never widen it.
- `as <name>` gives the use a local name, under which its models appear on the client (section 4) and which a relation's type names in PSL (`user flags:Flag`). Without `as`, the local name is the space id. After `as`, only the local name refers to the space in that source. A space id that is not a PSL identifier, such as `feature-flags`, must be given one; the `use` line is the one place PSL accepts such an id. A foreign key into such a space with no model used is written after `use feature-flags as flags {}`, which names the space and uses nothing.
- The space must be composed. A use of a space that is not composed, or of a model it does not expose, is refused when the contract is emitted (`CONTRACT.USE_SPACE_UNKNOWN`, `CONTRACT.USE_NOT_EXPOSED`).
- In TypeScript, `use(exposure, models?)` takes the owner's exposure, the value of its `exposes` section, so a contract built without emitting has the owner's data in hand. An extension that owns a space exports its exposure and model handles from its `/contract` entry, as Supabase already exports `AuthUser`. It does not export its whole contract there: what a user can name is what the owner exposes.
- A contract uses a space once. Writing two `use` lines for one space is refused (`CONTRACT.USE_DUPLICATE`).
- Any contract may use spaces: the application's, and a module's. A module's use is what its own client queries (section 6). Uses are not passed on: if module A uses module B, a contract that uses A does not reach B.
- Using a model and pointing a foreign key at it are separate. A foreign key into another space needs no use, as today; a use needs no foreign key.

**The copy.** When a contract is emitted, everything it uses is copied into a new section of its `contract.json`, `uses`, keyed by space id, with the local name inside the entry. Relations and foreign keys record the space id, as today, so the key matches them; the local name is only where the models appear on the client and how PSL writes the space. The data comes from the composed space's `exposes`: the installed extension's, or the folder space's last emitted `contract.json`. Emitting one space never emits another, so two modules that use each other emit in either order; if a module's source has changed and it has not been emitted, the application copies its last emitted exposure, and CI's emit-and-compare check catches the module. Each entry has the same planes as a contract, so the code that reads a contract reads an entry the same way:

```json
"uses": {
  "supabase": {
    "localName": "supabase",
    "form": { "models": [{ "namespace": "auth", "model": "AuthUser" }] },
    "exposureHash": "sha256:…",
    "access": { "auth.AuthUser": "read" },
    "domain": { "namespaces": { "auth": { "models": { "AuthUser": { … } }, "enum": { … } } } },
    "storage": { "namespaces": { "auth": { "entries": { "table": { "users": { … } }, "valueSet": { … } } } }, "types": { … } },
    "execution": { "mutations": { "defaults": [ … ] } },
    "requiredCapabilities": [ … ],
    "extensions": { … }
  }
}
```

What an entry holds is a closure. Each used model brings:

- its table, and for a polymorphic base, every variant and its table;
- the storage types, value sets, value objects and domain enums its fields use;
- its client-generated defaults (`@onCreate`, `@onUpdate`) from the owner's `execution` section;
- its relations to other models in the same entry. A relation to a model that is not in the entry is left out, and a many-to-many relation whose junction model is not exposed is left out;
- its table's foreign keys whose target is in the entry or in the using contract. A foreign key to any other table is left out;
- the capabilities and extension packs its columns need.

Supporting entities, such as a value set, are copied so that rows can be read and written; they are not queryable on their own. `form` records whether the use names models or takes everything, so `contract print` writes it back as it was written.

An entity's identity inside a contract becomes `(use?, plane, namespace, entity kind, name)`, with the use absent for the contract's own entities. This mirrors `CrossReference.space`, which a relation already carries. Storage elements are unique across the spaces of one database, so a table can still be found by namespace and name alone; models are not unique, so a domain lookup needs the use.

The storage hash and profile hash do not cover `uses`. The storage hash identifies the tables a space owns, and using another space's model changes none of them. A use's capabilities and packs are checked from the entry itself (section 6), so adding a use does not change the profile hash either, and a signed database stays signed.

**Format version.** A contract with `exposes` or `uses` is written in the next format version of `contract.json`. A contract with neither is written exactly as before, byte for byte, in its current version, so an application's CI check that emits and compares finds no difference after it upgrades Prisma. This is ADR 331's rule that a writer writes the oldest version that can hold the data. An earlier release refuses a contract in the new version with its existing error, `CONTRACT.FORMAT_VERSION_NEWER`; the compatibility policy does not promise that an earlier release reads what a later one wrote. An extension that starts exposing raises the lowest Prisma version it supports, as any extension does when it uses a new feature.

**Staleness.** The copy goes out of date when the owner changes what it exposes. The exposure hash is the signal, because it changes when, and only when, what a user receives changes. A change to the owner's private tables does not change it, so it causes no warning and no CI difference.

| What happened | What the user sees |
| --- | --- |
| The owner changed a private table | Nothing |
| The owner added a column to an exposed table and migrated; the application has not emitted again | At connect, a warning naming the space, the recorded and current exposure hashes, and the fix, `prisma contract emit` (`RUNTIME.USE_STALE`). Queries keep working; the new column is not in the types |
| The owner dropped or renamed an exposed column and migrated; the application has not emitted again | The same warning at connect. A query that selects the column fails with the database's error |
| The owner stopped exposing a model, or narrowed its access | On the application's next emit, a refusal or a warning naming the model (`CONTRACT.USE_NOT_EXPOSED`, `CONTRACT.USE_ACCESS_NARROWED`). Until then, the warning at connect |
| The application emitted again, but the owner's migration has not run yet (a rolling deploy) | The warning at connect, until the migration runs |
| CI emits and compares | Any of the cases above that changed the copy fails the check, before deploy |

The warning at connect is only a warning, as the compatibility policy requires for every signature check. For the runtime to see an owner's current exposure hash, the owner's signature row records it, in a new column of Prisma's own signature table, added by a migration of the Prisma contract space, which only adds within a major ([ADR 339](../../docs/architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). Three rules keep it true:

- **It is written on every run, not only when something is applied.** An exposure-only change moves no migration, and Supabase's first release that exposes models is exactly such a change. So `db init`, `db update`, `db migrate` and `db sign` write every composed space's current exposure hash, even when they apply nothing to that space. The value is the `exposes` hash of the snapshot that the space's head names (its pinned head ref for another space, the emitted contract's hash for the application's own). Emit replaces `exposes` in that snapshot, as it replaces the profile and `uses`, so an exposure-only change of the application's own space reaches it too, and deploys still read only committed files ([ADR 240](../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)).

  ADR 332 refused to let `db migrate` rewrite a signature when it applied nothing, because the signature decides routing and what `db verify` accepts, and a rewrite with no change behind it would hide one. The exposure hash decides neither: it only feeds a warning at connect. And a migrate-only production database, where `db sign` is refused, has no other way to learn that what an owner exposes changed. The ADR 332 amendment records this distinction.
- **It is stored with the storage hash it belongs to.** The row records the pair. A CLI from an 8.x release before this feature advances a space's storage hash and leaves the old exposure hash; the runtime sees that the pair's storage hash is not the row's current one and treats the exposure hash as unknown, which it reports at debug level, not as a warning.
- **The runtime checks for the column before reading it,** so a database whose Prisma contract space has not been brought up to date yet gives no error, only "unknown".

We copy, and do not refer to the owner's files, for four reasons. The contract stays self-contained: `contract.json` and `contract.d.ts` are all the client needs ([ADR 007](../../docs/architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)). Using a space does not change client construction. Enforcement is by absence: a private model is not in the contract, so there is no name to write, no type to check against and no table for the runtime to find. And the one emitted `contract.d.ts` types a relation from `Profile` to `AuthUser`.

### 4. Where used models appear on the client

Used models sit under the use's local name, in `db.orm`, `db.sql` and `db.enums`:

```ts
db.orm.supabase.auth.AuthUser   // PostgreSQL: use, namespace, model
db.sql.supabase.auth.users      // PostgreSQL: use, namespace, table
db.enums.supabase.auth.AalLevel
db.orm.flags.Flag               // SQLite and MongoDB: use, model
```

The local name is a name from the contract, because the contract wrote the use, so it may stand in `db.orm`, `db.sql` and `db.enums` under ADR 342. Emitting refuses a local name equal to one of the contract's own namespace names, or, on a target with one namespace, to one of its own model, table or enum names (`CONTRACT.USE_NAME_CONFLICT`). The author renames the use with `as`, or renames their own element. Both names are the author's, so the author resolves it, and an owner exposing more can never cause it.

We do not merge used models into the contract's own namespaces (`db.orm.auth.AuthUser` beside `db.orm.public.Profile`). Model names are not unique across spaces, so a merged surface could hold two models with one name, and an owner exposing a model with a name the application uses would stop the application emitting. Qualifying by the use keeps every name unambiguous, and shows the reader which space owns the table.

ADR 238 gives a flat surface only on a target with one namespace, and uses do not change which surface a facade gives. On such a target the contract's own models stay flat and used ones sit under the local name.

A custom collection class ([ADR 265](../../docs/architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md)) cannot be attached to a used model in the first version. Adding it later is an addition.

### 5. Relations into used models can be followed

A relation from a contract's own model to a used model is emitted as an ordinary relation in `contract.d.ts`, typed with the used model. `include`, relation filters (`where: { user: { email: … } }`) and selecting through the relation work as for the contract's own relations.

- A relation to a model the contract does not use, or that is not exposed, stays `never` and cannot be followed, as in 8.0. Its foreign key still works.
- Relations go one way. A relation in the owner's contract back to the application is impossible, because the owner does not know the application. A back-relation the application declares on its copy of a used model is possible in principle, but it would be a relation whose foreign key lives in the application while its field lives on another owner's model, and the ORM has nothing like it; it is left for later, and is an addition when it comes. Until then, start from the application's model: list profiles with their users, not users with their profiles.
- Writes through a relation follow the target's access. Connecting a profile to an existing user writes only the profile's foreign key column, and is allowed on a `Read` use. Creating, updating, upserting or deleting the user through the relation writes the used table, and is refused on a `Read` use, by the types and at run time (`ORM.USE_READ_ONLY`).
- Relations between two used models of the same space come with the copy, so `AuthUser.include('identities')` works when both are exposed and used.

### 6. One runtime, a client per contract

A client is created from one contract, as today: `postgres({ contract, url })`. Its execution context includes the contract's uses: the copied codecs' descriptors come from the stack, the copied generators from the generator registry, and the copied capabilities and packs are checked like the contract's own. A used column whose codec, generator or pack the stack lacks is refused when the client is created, naming it and the use (`RUNTIME.USE_REQUIREMENT_MISSING`).

**Several contracts on one runtime.** An application built from modules registers each module's contract when it creates the client, keyed by space id: `postgres({ contract, url, spaces: { audit: auditContract, flags: flagsContract } })`. Then `db.space('audit')` is a client typed by the audit contract, over the same runtime and connection, and `tx.space('audit')` joins a transaction. In NestJS, a module's `forFeature('audit')` provides `db.space('audit')`, so a module's code is typed by its own contract and never depends on a name the root chose. `db.space` refuses an id that was not registered.

- Registration happens at creation, so every registered contract is checked then, like the main one: its codecs, generators, capabilities and packs, its uses' requirements, and that its recorded space id matches the key (`RUNTIME.SPACE_CONTRACT_MISMATCH`). Nothing is checked for the first time in the middle of a request or a transaction.
- Each registered contract gets its own execution context. The runtime keeps one context per space id.
- A plan carries the space id of the contract it was built from, beside its storage hash. The runtime picks the context by space id, and validates, lowers, prepares, encodes and decodes with that context. The storage hash alone cannot pick one: two contracts can share a storage hash, for example two that own no tables, or two that differ only in their uses. A plan with no space id is the main contract's, so every plan an 8.0 lane builds means what it meant. The space id is set by the execution context a plan is built through, not by each lane, so a lane that builds through a registered space's client gets it without knowing about spaces. Registering the main contract's own space id as a key is refused (`RUNTIME.SPACE_CONTRACT_MISMATCH`). A registered contract that records no space id, one emitted before the feature, is trusted under its key.
- Middleware sees, in its activity context, the contract of the plan's space. Today that context is built once per runtime (`sql-runtime.ts`); it becomes one per registered space.
- Registering a full contract is a deliberate step outside the goal, like raw SQL: it reaches every model of that space, private ones included. It is visible where the client is created and nowhere else. An application registers the contracts of its own modules. An extension's full contract is reachable as a value today, through its control descriptor's `contractSpace.contractJson`, which ADR 212 requires; so the client refuses a key that is the id of an extension in its stack (`RUNTIME.SPACE_IS_EXTENSION`), and an application that wants an extension's private tables has to go out of its way to get them. Where the database has access control, it still decides.

The rest of the runtime:

- **Transactions** cover the main contract's tables, used tables and every registered space, because they share the connection.
- **Plans.** A statement that joins `public.profile` and `auth.users` is one plan of the application's contract. This holds today: nothing in the runtime refuses a table because another space owns it.
- **Lookups.** Every lookup in the ORM and the query lanes is keyed by namespace and model or table today: about 51 places at the type level and about 25 at run time, most of them through a few helpers such as `modelOf`. Each gains an optional use, mirroring `CrossReference.space`; absent means the contract's own, so the existing lookups keep their meaning, and only the paths that can reach a used model learn the new part. This is most of the work of building the feature.
- **Signature checks.** At connect, the client reads, in one statement, the signature rows of the main contract's space, every registered space and every used space. It compares each registered space's storage hash and each use's exposure hash (section 3), and warns on a mismatch, a missing row or an unreadable row. A Supabase role that cannot read Prisma's own tables gets the existing warning that the signature is unreadable, once, and the connection is not otherwise affected. The runtime reads signatures through `ContractSignatureReader`, an interface each SQL target implements, whose `readSignature(queryable)` reads only the application's row. A new optional member, `readSignatures(queryable, spaces)`, is added with the feature; a target that does not have it is not asked about other spaces, and the client says so once at debug level. That keeps every target written for 8.0 working unchanged, as the compatibility policy requires of a new member on an interface users implement.
- **Cascades.** The ORM works out which rows a delete or update changes through referential actions (`statement-graph/changed-by.ts`), and middleware and the activity tree read that. Today it walks only the contract's own tables. It must also walk the foreign keys of the copied tables. Storage elements are unique across the spaces of one database, so matching a foreign key's target by namespace and table stays correct. A cascade the database runs into a table the contract does not use stays invisible to it, as a cascade into any table outside the contract is today; its documentation says so.
- **The cache middleware's default key** is a hash of the plan's storage hash, its SQL and its parameters (`content-hash.ts`), and relies on a migration changing the storage hash to invalidate entries. A migration of a used table changes neither the application's storage hash nor, for a column whose type changes, the SQL. So the key also covers the plan's space id and the exposure hashes of the uses the plan touches, and the reference for `contentHash` says so. A plan that touches no use, from the main contract, keeps today's key.
- **Writes** to a model used for reading only are refused by the types, and at run time before a statement is built, by the ORM and by the SQL builder alike (`ORM.USE_READ_ONLY`).

### 7. Commands

- `contract emit` writes `uses` into any contract that uses spaces and `exposes` into any that exposes models. It reads other spaces' last emitted files and never emits them.
- `contract print` writes `use` lines, their `as` names and form, and `@@expose` attributes, so a contract round-trips. It must also write the foreign key into another space that it refuses today.
- `contract infer` is unchanged: an introspected database does not say what another space exposes.
- `migration plan` and the runner change as section 1 says: composed spaces from every source, and the dependency order. Uses create nothing in the database.
- `db sign` and `db verify` treat the contract's own space as today; its storage hash does not move when its uses change. `db init`, `db update`, `db migrate` and `db sign` record every composed space's exposure hash, as section 3 says.
- The snapshot store keeps one contract per storage hash ([ADR 240](../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)) and replaces only the profile when a contract with the same hash is emitted again. A data migration types its queries from a snapshot, so emitting also replaces the `uses` of the entry at the emitted hash, as it replaces the profile; otherwise a data migration that reads a used table would be typed against an old copy.

### 8. MongoDB

The design is the same for both families: a MongoDB owner exposes models over collections, and a use copies them. The MongoDB family already composes contract spaces for migrations and reads a signature per space (`2-mongo-family/9-family/src/core/control-instance.ts`), but its client, like the SQL client, holds one contract. Its ORM is keyed by model name and is flat, so used models sit at `db.orm.<use>.<Model>`. MongoDB relations are references between collections and embedded documents; a reference into a used model is followed as in section 5, and embedding across spaces is not possible, because an embedded document belongs to its owner's collection. The SQL family is built first.

### 9. Supabase

Supabase exposes `auth.AuthUser`, `auth.AuthIdentity`, `auth.AuthSession` and `storage.StorageObject` for reading, and nothing for writing: creating users and resetting passwords go through its admin interface, not the tables.

Its client binds a database role per client (`asAnon()`, `asUser(jwt)`, `asServiceRole()`), and only `service_role` holds grants on `auth`. Exposure and use decide what can be written, not who may run it, so the Supabase extension narrows its own role-bound clients: on the `anon` and `authenticated` clients, its types leave out `db.orm.supabase` and type every relation into a used Supabase model as `never`, and its run-time client refuses such a query before it is sent (`SUPABASE.ROLE_CANNOT_READ`). The SQL family's contract types provide the type operation the extension needs, `WithoutUse<Contract, 'supabase'>`, which removes the use of one space, named by its space id whatever the application called it, and every relation into it, from a contract type. So the page that lists profiles with each user's email runs on the `service_role` client, and on the others the same query does not compile.

Supabase's role-bound clients have no `space()`, so registering spaces does not get around the narrowing on a role; and `spaces` refuses the key `supabase` (section 6).

The secondary root `db.asServiceRole().supabase` keeps working. Once Supabase exposes its models it is redundant; it can be deprecated in that release and removed in Prisma 9.

## What the framework must gain

The repository's rule is that work does not add to the framework domain, `packages/1-framework`, and that a design which does must be raised with the maintainers before it is built. This one does, in these places:

| Package | What changes |
| --- | --- |
| `0-foundation/contract` | The `Contract` type gains `exposes` and `uses`; validation of both; `canonicalization.ts`, whose list of root keys is fixed; the exposure hash beside the storage hash; an entity coordinate with an optional use |
| `1-core/config` | `spaces` in the config type; `composedExtensionContracts` becomes `composedSpaceContracts` |
| `1-core/framework-components` | `ContractSpace` gains the space id for folder spaces |
| `2-authoring/psl-parser`, `psl-printer` | The `use` declaration, `as` and its model list; reserving `use` and `expose` (before 8.0, below) |
| `3-tooling/config-loader` | Resolving `spaces` entries and folder configs into one list |
| `3-tooling/emitter` | Typing uses in `contract.d.ts`; a relation into a used model typed as a relation |
| `3-tooling/cli` | The aggregate loader built from composed spaces; pinning folder spaces; writing exposure hashes on every database command |
| `3-tooling/migration` | Composed spaces in the integrity checks; dependency order and the cycle refusal |
| `3-tooling/language-server` | `use`, `as` and `@@expose` |

Why we think the rule's concern does not apply: contract spaces are already a framework concept. `ContractSpace` is defined in `framework-components`, `CrossReference.space` in the contract package, and the aggregate of spaces in the framework's migration tools. Exposure and use are relations between spaces, and every family, including one we do not support yet, means the same by them: a space offers some of its models to others, and another space names which it uses. Neither says anything about rows, documents or columns. The root of the contract is validated by family code, but its type and its canonical key order belong to the framework, and neither unhashed root section that exists fits: `extensions` is the opaque per-pack payload, and `meta` is free-form. The family-specific parts stay in the families: what kinds of model can be exposed, how used storage entities are typed and queried, the lookups and runtime work in section 6, and Supabase's role narrowing.

## Decision records this changes

When the design is accepted, these records are edited in place to say what is true:

- **ADR 212, Contract spaces.** "There is no merged contract on disk" becomes: a contract carries copies of the models it uses from other spaces, under `uses`, and is still the only contract of its own space. Composition comes from every source, not only `extensions`, and spaces are applied in dependency order.
- **ADR 221, Contract IR two planes.** Entities still live in exactly two planes, and the planes may also appear inside a `uses` entry; an entity's coordinate gains an optional use.
- **ADR 226, Cross-contract foreign-key references.** It decided that `extensions` is both the dependency declaration and the import declaration, and rejected a PSL `use … as` directive while keeping it as a later addition "if name collisions ever make aliasing necessary". This design makes that split: composition in the config, use in the contract source. Its relations become followable once the target is used. It refused references from a dependency back to its dependent; that is deliberately reversed for the modules of one application, which may reference and use the application's space, while an extension still cannot name a particular application. Two of its statements are not true of the code and are corrected: that two contracts declaring the same model is a load error, and that the aggregate refuses cycles and reverse references (only the control stack refuses cycles, among extension packs' declared dependencies).
- **ADR 237, Supabase secondary root.** It decided that the application's and the extension's contracts are never merged and that each runtime is bound to one contract, and rejected exposing extension tables on the application's surface. Its reasons were that a merged contract has a storage hash matching neither source, that codec registries collide, and that signature verification has no answer. Uses avoid each: the application's storage hash is unchanged, codecs come from the one stack, and each use is checked against its owner's exposure hash. So the application's surface does carry the extension's exposed models, and one runtime serves several contracts, each with its own execution context and picked by the plan's space id.
- **ADR 332, Hashes.** A fourth hash, the exposure hash, over `exposes`, by the storage hash's rules, frozen from the release that introduces it.
- The Migration System and MongoDB Family subsystem documents, which state the alphabetical order.
- A new record for this design.

The glossary gains entries for contract space, space id, composition, exposure, use and exposure hash, and its entry "Namespace", which today means an extension's name, is split from the meaning ADR 221, 223 and 238 give it, a database schema.

## Error codes

| Code | When |
| --- | --- |
| `CONFIG.SPACE_ID_CONFLICT` | Two composed spaces have one id |
| `MIGRATION.SPACE_DEPENDENCY_CYCLE` | Spaces depend on each other in a cycle |
| `CONTRACT.EXPOSE_VARIANT` | A variant is marked without its base |
| `CONTRACT.EXPOSURE_NARROWED` | Warning at the owner's emit: a breaking change to an exposed model |
| `CONTRACT.USE_SPACE_UNKNOWN` | A use names a space that is not composed |
| `CONTRACT.USE_NOT_EXPOSED` | A use names a model the space does not expose, or no longer exposes |
| `CONTRACT.USE_ACCESS_NARROWED` | Warning at emit: a used model's access was narrowed |
| `CONTRACT.USE_NAME_CONFLICT` | A use's local name equals one of the contract's own names |
| `RUNTIME.USE_REQUIREMENT_MISSING` | A used column's codec, generator or pack is not in the stack |
| `RUNTIME.USE_STALE` | Warning at connect: a use's exposure hash differs from the owner's |
| `CONTRACT.USE_DUPLICATE` | A contract uses one space twice |
| `RUNTIME.SPACE_CONTRACT_MISMATCH` | A registered contract's space id differs from its key in `spaces`, or the key is the main contract's own space |
| `RUNTIME.SPACE_IS_EXTENSION` | A key in `spaces` is the id of an extension in the stack |
| `ORM.USE_READ_ONLY` | A write to a model used for reading only, from the ORM or the SQL builder |
| `PSL.RESERVED_NAME` | An extension contributes a block or attribute under a reserved name (before 8.0, below) |
| `ORM.RELATION_OTHER_SPACE` | Following a relation into a space the contract does not use (before 8.0, below) |
| `SUPABASE.ROLE_CANNOT_READ` | A Supabase role-bound client queries a model its role cannot read |

## What must change before 8.0

From 8.0.0, an application must upgrade to any later 8.x with no change to its code, its generated files or its database (`projects/ga-compatibility/spec.md` on the branch `ga-compatibility`). Each part of the design was checked against that:

| Part | What an 8.0 application has | Effect of adding it in a later 8.x |
| --- | --- | --- |
| `exposes`, `uses` in `contract.json` | Neither | Present only in contracts that use them, written in the next format version; other contracts are emitted byte for byte as before. No hash covers them. |
| Storage hash, profile hash | Cover `storage` and the required capabilities | Unchanged for every contract. |
| A relation into another space | `never` in emitted `contract.d.ts` | Stays `never` until the contract uses the target and emits again. That turns a compile error into working code. |
| `db.orm`, `db.sql`, `db.enums` | The contract's own names | Use names appear only for uses the author writes, checked against their own names at emit. |
| The `spaces` client option, `db.space` | Absent | A new option, and a new member on `db`, which holds only our names. |
| Query plans | Carry a storage hash | Also carry a space id when built from a registered contract; a plan without one is the main contract's, as every 8.0 plan is. |
| Client construction, `PostgresClient<Contract>` | As today | `postgres({ contract, url })` is unchanged, and uses are part of `Contract`. Typing `db.space` needs a third type parameter, the registered contracts, after `TCollections`, defaulting to none, so `PostgresClient<Contract>` keeps its meaning. |
| `prisma.config.ts` | `extensions` composes spaces | `spaces` is a new key; `extensions` keeps working. |
| Apply order | Alphabetical, application last | The earliest order by today's rule that respects foreign keys and storage types; the same as today's for every project whose order works today on an empty database. |
| The signature table | Storage and profile hashes | A new column for the exposure hash, added by the Prisma contract space's own migration. |
| `ContractSignatureReader` | `readSignature(queryable)` | A new optional member; targets without it are not asked about other spaces. |
| The cache middleware's key | Storage hash, SQL, parameters | Also the exposure hashes of uses a plan touches; unchanged for plans that touch none. The key is not specified behaviour. |

Three things cannot wait:

1. **Reserve the PSL names `use` and `expose`.** Today an extension may register a top-level block named `use` or a model attribute named `@@expose`. If one does during 8.x, then adding either as a built-in name later would stop that extension loading, and with it every application that uses it, which the compatibility policy forbids. Before 8.0, the parser reserves `use` as a top-level keyword and `expose` as a model attribute name, and refuses either as a contributed name when the stack is assembled (`PSL.RESERVED_NAME`, a new check). A PSL source that writes `use` or `@@expose` gets the parser's existing error for an unknown declaration or attribute until the feature gives them meaning. The TypeScript builder needs no reservation: `defineContract`'s options and the model builder's methods are ours, and packages cannot add to them.
2. **Type a relation into another space as `never` in the TypeScript builder too.** A contract written in TypeScript and passed to the client without emitting (`postgres<typeof contract>({ contract })`) types such a relation as the general `ContractRelation` (`BuiltRelation` in `packages/2-sql-family/2-authoring/contract-ts/src/contract-types.ts`). Checked on 2026-12-17 with a type check and one run against a mocked driver: `db.orm.public.Profile.include('user')` compiles, `user` gets a type that means nothing, and the call throws `Model "AuthUser" has no field "id" the contract names`, with no error code, before any SQL is sent. In this design the relation is `never` until its model is used. The builder must type it `never` before 8.0, with a type test for both ways of using a contract, so that code which compiles in 8.0 keeps its meaning.
3. **Refuse to follow a relation into another space at run time.** The ORM resolves a relation's target by namespace and model and ignores `to.space`. If the application has its own model with that namespace and name, following the relation, from JavaScript, through a cast, or in the TypeScript flow above, silently reads the application's table and returns wrong rows. Before 8.0, the ORM refuses to follow a relation whose target carries a space, with `ORM.RELATION_OTHER_SPACE`, at the point the relation is followed: `include`, a relation filter, or a nested write. It must not refuse where it resolves relations (`resolveModelRelations`), because that runs for every query on the model, and `Profile.all()` works today. The feature later narrows the refusal to spaces the contract does not use.

All three are small. None changes what an 8.0 application emits.

## Alternatives considered

- **Merge used models into the contract's own namespaces** (`db.orm.auth.AuthUser`). Rejected: model names are not unique across spaces, so a merged surface can hold two models with one name, and an owner's new exposure could stop an application emitting.
- **Refer to the owner's contract files instead of copying.** The client would load several contracts, its construction would change, the runtime would check the files against one another, and `contract.d.ts` would import types from the pinned copies. Rejected: more parts to keep in step, and no gain the copy does not give.
- **Use the owner's storage hash as the staleness signal.** Rejected: every change to an owner's private tables would warn every application that uses it, and fail its CI check, while a change to exposure would give no signal at all.
- **Everything composed is queryable.** Rejected: an extension's internal tables, such as pgvector's space or CipherStash's configuration tables, would become part of the application's typed surface, and the extension could no longer change them in a minor release.
- **The application alone decides, with no exposure by the owner.** Rejected for the same reason.
- **Unmarked models are exposed.** Rejected: see section 2.
- **Exposure marks in `storage`, as control policy is.** Rejected: exposure changes nothing in the database, and in `storage` it would change the storage hash and force a migration that does nothing.
- **A foreign key into another space requires the target to be exposed.** Rejected: see section 2.
- **Authorization in Prisma**, a rule set saying which roles may reach which tables. Rejected: the database decides access where it can, a second rule set could disagree with it, and many databases have no roles. An extension can narrow its own clients, as Supabase does.
- **A separate runtime per space**, the Supabase secondary root generalised. Rejected: no transactions across spaces and no relations between them, which the module scenario needs.
- **Modules query through the root's contract only**, with the root using every module. Rejected: a module's code would depend on names the root chooses and can rename, and the module's own uses would have no client.
- **A client for any contract value, registered on first use** (`db.withContract(contract)`). Rejected: a contract met for the first time mid-request is checked mid-request, possibly inside a transaction on a single-connection serverless client, and any full contract value, such as an extension's, would reach that space's private models from anywhere in the code. Registering at creation keeps the checks and the one deliberate step in one place.
- **Uses as apply-order dependencies.** Rejected: uses create nothing in the database, and two modules that use each other would be refused as a cycle.
- **Folder spaces read in place, not pinned.** Rejected: an application deployed from its own folder would lack its modules' migrations, and a project would have two layouts.
- **The owner's storage hash in the signature row as the runtime's staleness signal, or no runtime signal.** The first is rejected above. With no runtime signal, a deploy that runs an owner's migration before the application's new copy reaches it would fail at the first query that touches a changed column, with nothing naming the cause.
- **Keep composing through `extensions` only.** Rejected: a module of the application is not an extension, and writing a control descriptor by hand to pretend it is one is ceremony the module scenario cannot accept.
- **The words `import` and `export`.** Rejected: see the start of the design.

## Related

- [ADR 212 — Contract spaces](../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)
- [ADR 221 — Contract IR two planes](../../docs/architecture%20docs/adrs/ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md)
- [ADR 224 — Control policy](../../docs/architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)
- [ADR 226 — Cross-contract foreign-key references](../../docs/architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md)
- [ADR 237 — Supabase-internal access is a `service_role`-only secondary root](../../docs/architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)
- [ADR 238 — Always-qualified builder surface](../../docs/architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)
- [ADR 240 — Contract snapshots live in a content-addressed store](../../docs/architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)
- [ADR 331 — Stored files carry a format version](../../docs/architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)
- [ADR 339 — Each target has a contract space for Prisma's own tables](../../docs/architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)
- [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](../../docs/architecture%20docs/adrs/ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md)
- The ticket for `contract print` writing a relation into another space (TML-3326)
