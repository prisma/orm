---
changes:
  - id: psl-namespace-unbound-spelling
    summary: |
      PSL reads only `namespace unbound { … }` as the late-binding namespace. `namespace __unbound__ { … }`, which it read as the same namespace, is now an ordinary namespace named `__unbound__`: on PostgreSQL it declares a schema of that name, and SQLite, MySQL, MariaDB and MongoDB refuse it, as they refuse every namespace block. Rename each `namespace __unbound__` block to `namespace unbound`, and each type qualified as `__unbound__.Name` to `unbound.Name`, before you emit the contract with this release.
    detection:
      glob: "**/*.prisma"
      matches:
        - '\bnamespace\s+__unbound__\b'
        - '\b__unbound__\.[A-Za-z_]'
  - id: unbound-namespace-id
    summary: |
      The late-binding namespace, whose database or schema comes from the connection, has the id `unbound` in every file Prisma writes; until now `contract.json`, `contract.d.ts` and a migration's operations called it `__unbound__`. Every model on SQLite, MySQL, MariaDB and MongoDB is in it, and so is everything PSL declares in `namespace unbound { … }` on PostgreSQL, so the storage hash of every such contract changes, and with it the snapshot directories, the migrations and the refs that name it. Before upgrading, deploy every pending migration to every database. Then, in a release of your own app that upgrades Prisma and every extension and adds no migration, run the colocated script, which renames the id and rewrites every hash in the project's stored files, run `prisma contract emit`, and rename `__unbound__` to `unbound` in your code, such as `FieldOutputTypes['__unbound__']`, `FieldInputTypes['__unbound__']` and `db.enums.__unbound__`. In that release's deploy, run `prisma db sign --no-advance-ref` and then `prisma db migrate` against every database that existed before it.
    detection:
      glob: "**/*.{json,ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '__unbound__'
    script: ./scripts/unbound-namespace-id.ts
---

# The late-binding namespace is `unbound` everywhere

Some declarations name no database schema: every model on SQLite, MySQL, MariaDB and MongoDB, and everything in `namespace unbound { … }` on PostgreSQL. They are in the late-binding namespace, whose database or schema comes from the connection. PSL wrote it as `namespace unbound` (and also accepted `namespace __unbound__`), but every file Prisma writes called it `__unbound__`. Now every file calls it `unbound` too:

```diff
 "storage": {
   "namespaces": {
-    "__unbound__": {
-      "id": "__unbound__",
+    "unbound": {
+      "id": "unbound",
       "entries": {
```

Your project needs `unbound-namespace-id` if any file under it contains `__unbound__`, which is the case when:

- it uses SQLite, MySQL, MariaDB or MongoDB;
- it uses PostgreSQL with `namespace unbound { … }` in its PSL;
- it uses PostgreSQL with an extension whose contract has the namespace, such as pgvector, PostGIS or citext: the snapshot of that extension's contract in `migrations/snapshots/` names it, and the copy of its migrations in `migrations/<extension>/` names that snapshot's hash.

A PostgreSQL project with none of these has nothing to do. Do the two changes in this order: first `psl-namespace-unbound-spelling`, which applies only if your PSL writes `__unbound__`, then `unbound-namespace-id`.

## `psl-namespace-unbound-spelling`

PSL read `namespace unbound { … }` and `namespace __unbound__ { … }` as one namespace, the late-binding one. Now only `namespace unbound` is. A block written `namespace __unbound__` is an ordinary namespace with that name: on PostgreSQL it declares a schema named `__unbound__`, and SQLite, MySQL, MariaDB and MongoDB refuse it, as they refuse every namespace block. Rename it, and write a type qualified by the namespace as `unbound.Name`:

```diff
-namespace __unbound__ {
+namespace unbound {
   role anon {}
 }

 model Post {
-  author __unbound__.User
+  author unbound.User
 }
```

Do this before you run `prisma contract emit` with this release. Otherwise the emitted contract has a namespace `__unbound__` that your databases do not have, and signing them in step 4 of `unbound-namespace-id` fails.

## `unbound-namespace-id`

### What changes

In `contract.json` and each snapshot of it, the id `__unbound__` becomes `unbound`:

- as the key of the namespace in `storage.namespaces` and `domain.namespaces`, and its `id`;
- as each `namespace` or `namespaceId` that names it: for example a model's table, a model in `roots`, a relation and its join table, a variant, a table a foreign key points at, an enum, a default value in the `execution` section.

In `contract.d.ts`, the id changes in the same places, both as a key (`readonly unbound: {`) and as a string (`'unbound'`). Change your code wherever it uses `__unbound__` as a key:

| Before | After |
| --- | --- |
| `FieldOutputTypes['__unbound__']['User']` | `FieldOutputTypes['unbound']['User']` |
| `FieldInputTypes['__unbound__']['User']` | `FieldInputTypes['unbound']['User']` |
| `db.enums.__unbound__.Role` | `db.enums.unbound.Role` |
| `typeof models.__unbound__.User` | `typeof models.unbound.User` |
| `Models.unbound_User` | `Models.unbound_User`, unchanged: model type names already used `unbound` |

In each migration's `ops.json` and `migration.ts`, an operation on a table in the namespace names the schema `unbound`:

```diff
-this.addColumn({ schema: '__unbound__', table: 'user', column: col('avatar', 'text') }),
+this.addColumn({ schema: 'unbound', table: 'user', column: col('avatar', 'text') }),
```

The storage hash covers the namespace id, so every contract with the namespace gets a new storage hash, and a new execution hash when its `execution` section names the namespace. The storage hash names a contract in all of these places. The script writes the new hash into each file, and step 4 writes it into each database:

- the snapshot directory `migrations/snapshots/<hash>/`;
- `from` and `to` in each `migration.json`, and the query plans of a data migration in its `ops.json`;
- `migrationHash` in each `migration.json` whose `from`, `to` or operations change;
- `hash` in each ref file, `migrations/app/refs/<name>.json` for the application and `migrations/<extension>/refs/head.json` for an extension;
- the hashes in each `migration.ts`, in its snapshot imports and its `describe()`;
- the contract signature Prisma keeps in each database, which step 4 updates.

### A project whose migrations you regenerate

Some example or test projects have no database to keep: a script of their own deletes their migrations and plans them again from their PSL. For such a project, run that script with this release instead of following the steps below, and recreate its databases. Every other project keeps its applied migrations and their snapshots, and follows the steps.

### 1. Bring every database to the newest contract first

With the Prisma release you use now, deploy every pending migration to every database the project uses: development, staging, production and any other. Include the migrations of every extension, which Prisma keeps in `migrations/<extension>/`, as well as the application's in `migrations/app/`. `prisma migration status`, run against a database, lists what is still pending for the application and for each extension.

Step 4 signs each database at the newest contract. That is safe only for a database that already has every migration; step 4 says what to do with one that does not.

### 2. Upgrade Prisma and every extension, and run the script

Make the upgrade a release of your application on its own: upgrade Prisma, and each extension to its newest version (an extension this change does not affect may have none), and add no migration of your own in it. Step 4 marks each database as at the newest contract, so `prisma db migrate` would skip a migration added in the same release without running it. An extension that declares a PostgreSQL database extension in the namespace, such as pgvector, PostGIS or citext, must be upgraded with Prisma: Prisma refuses an older version of it with `CONTRACT.PACK_CONTRIBUTION_INVALID`.

Commit your work, so the script's changes can be reviewed and undone with git. Then run the script from the project root; `<path-to-this-guide>` is the folder that holds this guide, wherever your upgrade tooling put it:

```sh
node <path-to-this-guide>/scripts/unbound-namespace-id.ts
```

Node 24, the version Prisma 8 requires, runs the TypeScript script directly. The script reads and writes files only and needs no database. It walks the project, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot, and finds:

- every contract: any `*.json` file with `targetFamily` and `storage`, so the emitted `contract.json` and every snapshot, with the `contract.d.ts` beside it;
- every migration: a `migration.json` with an `ops.json` beside it, and the `migration.ts` in the same folder;
- every ref file: a `*.json` file that has a `hash` field and is in a `refs` folder or a folder below one.

Before it changes anything, it checks each contract that still has the namespace `__unbound__`:

- its stored storage and execution hashes must be the hashes its content gives;
- a snapshot's folder must be named by its storage hash;
- `__unbound__` must appear only as a namespace id.

It also checks that each `migrationHash` is the hash of its migration.

Then it:

- renames the id and rewrites the hashes in every file listed under "What changes", keeping every other byte of each file;
- rewrites the copies of the extensions' migrations in `migrations/<extension>/` the same way, so they hold what the upgraded extensions ship. It has to: `prisma contract emit` writes an extension migration that is missing from the folder, and leaves one that is there as it is;
- renames each snapshot folder that is not named by its storage hash while its stored hash is the hash of its content, such as one a stopped run already rewrote;
- prints each file it rewrote, each folder it renamed and each hash it replaced.

A second run changes nothing. A run that stops partway, for example on a full disk, can be run again to finish.

The script can end in two other ways, both with exit code 1:

- **A check failed.** It changes no file and prints one line for each problem, usually with what to do, such as restoring the file from git. Fix each one and run the script again.
- **It could not rewrite some files.** It upgrades everything else, then lists the files it left unchanged, each with the reason and what to do:

  | Left unchanged | What to do |
  | --- | --- |
  | A migration or ref in `migrations/<extension>/` that names a contract no snapshot in the project has | Delete that extension's folder; `prisma contract emit` in step 3 writes it again from the upgraded extension. |
  | Such a migration anywhere else | Restore the missing snapshot from git and run the script again. |
  | Such a ref anywhere else | After the upgrade, set it again with `prisma migration ref set <name> <contract>`, where `<contract>` is a storage hash or a migration directory name. |
  | A `contract.d.ts` whose hashes do not match its contract, or a `migration.json` the script could not rewrite | What the line says: emit the contract again, restore the files from git, or set the values it prints by hand. |

### 3. Emit the contract, rename the id in your code, and commit

Run `prisma contract emit`. It writes the contract with the hashes the script gave it. It may lay out `contract.d.ts` differently, because `'unbound'` is shorter than `'__unbound__'`; the types are the same.

Then rename `__unbound__` to `unbound` where your code names it, as the table under "What changes" shows. A contract you build with `defineContract` gets the new id from Prisma, so only code that writes `__unbound__` itself changes. Run your type check to find every place. Commit the result with the script's changes.

### 4. Sign every database in that release's deploy

Each database's contract signature records the storage hash of the contract it was last moved to, which is the old hash. `prisma db sign` checks that the database matches the contract of the application and of each extension, then writes the new hashes into the signature. It changes none of your tables.

In the deploy of the release that upgrades Prisma, run these two lines in place of the usual `prisma db migrate` alone, against every database that existed before that deploy:

```sh
prisma db sign --no-advance-ref
prisma db migrate
```

- `--no-advance-ref` keeps `db sign` from writing a ref file and a snapshot into the checkout the deploy runs from.
- A database whose change policy permits only migrations, usually production, refuses `db sign`, which is not a migration, with "This database's change policy permits only migrations". For it, the first line is `prisma db sign --no-advance-ref --force`. `--force` overrides only that refusal; `db sign` still checks the database against every contract before it writes a signature.
- A database created during or after that deploy has no signature and needs only `prisma db migrate`. Do not run `db sign` on it: the empty database does not match the contract, and `db sign` exits with code 4.

If one deploy script both upgrades existing databases and creates new ones, tell them apart by the code `prisma db verify --signature-only --json` reports, `CONTRACT.SIGNATURE_MISSING` for a database with no signature. `--json` prints compact JSON, with no space after the colon, which the pattern below relies on:

```sh
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *'"code":"CONTRACT.SIGNATURE_MISSING"'*) ;;
  *) prisma db sign --no-advance-ref ;;
esac
prisma db migrate
```

Add `--force` to the `db sign` line where the change policy permits only migrations.

A database that did not get every application migration before the upgrade is behind. Sign it at the contract it is at instead, then let `db migrate` apply the rest:

```sh
prisma db sign --no-advance-ref <migration directory name>
prisma db migrate
```

- `<migration directory name>` is the folder of the last application migration the database applied, such as `20261128T0807_add_post_meta`. To find it, run `prisma migration log` against the database. It lists the migrations the database applied, oldest first. When extensions have migrations too, it has a Space column: take the last row whose space is `app`.
- Add `--force` to the first line where the change policy permits only migrations.
- This route signs every extension at its newest contract, so it works only for a database that is behind in the application's migrations alone. A database that is also behind in an extension's migrations has to be brought fully up to date with the release you used before, as step 1 says, before you deploy the upgrade to it.

After the deploy, `prisma db verify --signature-only` passes against every database. Remove the `db sign` line once the release is deployed to every database.
