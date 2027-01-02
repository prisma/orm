---
changes:
  - id: mongo-document-shapes
    summary: |
      `contract emit` now lists the documents each MongoDB collection holds, under `documentShapes` in `contract.json`, and names the data type of each stored value. Every MongoDB contract that has a collection gets a new storage hash with it. Emit the contract, then bring each database to it: with a migration, with `db update` if the project has used that so far, or, where Prisma 8 has only signed the database or another program changes it, with `db sign`. Until then `db verify` fails.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-document-shapes`

A change to a stored field now changes the storage hash, unless a collection stores several root models and a rename or a replaced model in the same step hides the change. Before, a field that got another stored name went unnoticed in a collection without a validator, and existing documents read as missing it.

Files that are already in the project stay as they are: do not edit or rewrite old migrations and snapshots. Follow these steps in order.

1. **Upgrade the whole team, and CI, together.** An earlier release refuses the new `contract.json` with `CONTRACT.VALIDATION_FAILED` ("documentShapes must be removed"). It changes nothing when it does. A colleague who sees this, or whose `prisma migration status` advises `prisma contract emit`, has to upgrade, and must not emit: the earlier release would write the old `contract.json` again.
2. **Run `prisma contract emit`** and commit the result. If it refuses the schema, follow the instruction for the error first, such as `mongo-embedded-model-ownership`. Keep the way the documents are stored, unless that instruction says to change it. Make no other change to the schema in this step. If `mongo-uuid-and-binary-subtypes` has you change a field to `Uuid`, do that after step 3, in the same deployment.
3. **Bring the development database to the new contract.** Take the first case that fits:
   - **The project has migrations** (a `migrations/app` folder that holds migrations, not only `refs`), **or you are handing the database over to Prisma 8 now:** if Prisma 6 is still in use to change the database, such as by `db push`, ask the user which of the two changes it. If it is Prisma 6, take the second case, and ask the user whether the migrations in `migrations/app` may be deleted (keep `refs`): after signing, `prisma db migrate` can't use them. Otherwise run `prisma migration plan --name document-shapes`, read the plan, commit the migration, and run `prisma db migrate`. If the contract source is still a Prisma 6 schema and you are handing the database over now, take the second case first, and hand the database over after it. Do not sign a contract that no migration leads to yet: the next `prisma db migrate` would stop with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.
   - **Prisma 8 has only signed the database so far, or Prisma 6 or another program still changes it:** check the documents as described under "Before you sign", then run `prisma db sign`. With a Prisma 6 schema, do this before you move the schema to Prisma 8's schema language, even if you signed the database before. If `prisma db sign` refuses because the database doesn't match, change the index or validator with the program that owns the database, and don't run `prisma db update`, even if the error advises it. Expect this if the contract has a validator with number fields, or with a `Time` or a `Duration`: the database needs the new validator first, as `mongo-number-fields` and `mongo-time-patterns` say.
   - **The project has changed the database only with `prisma db init` or `prisma db update` so far, and nothing else changes it:** run `prisma db update --dry-run` and read the plan. If it drops a collection, stop and ask the user. Otherwise run `prisma db update`.

   Then run `prisma db verify`, which fails until this is done.
4. **Leave every other database to the way the project deploys.** Do not run these commands on a production or shared database yourself. Where the pipeline runs `prisma db migrate` or `prisma db update`, the change reaches those databases with the next deployment after it is merged. A project that signs its databases may have no such step: tell the user which databases still need the check of the documents and `prisma db sign`. On each database `prisma db verify` fails until then. Running applications are not affected, because the MongoDB client does not compare signatures.

### Read the plan before you apply it

The plan lists every collection under "What changed", because each one now has its list of documents. That is expected. When nothing else in the schema changed, the only operations are those of `mongo-number-fields` and `mongo-time-patterns`: one "Update validator" for each managed collection with an `Int`, `BigInt`, `Float`, `Time` or `Duration` field, which names only such fields as changed. A `Time` or a `Duration` that names an enum doesn't count. Without such a collection the migration has no operations, and the command says so.

Any other operation comes from a change to the schema that was not noticed when it was made: in a collection whose control policy is not `managed`, or while the project used a Prisma 6 schema. The plan does not always ask about such a change. For a field that got another stored name, it renames the field in the documents of a collection that is `managed`. Check what the documents hold before you apply it or answer a question.

In a collection that is not `managed`, the plan never changes documents, and it does not say that they differ. If a stored name or a type changed there, look at some of its documents, as described under "Before you sign".

A field that a Prisma 6 schema marks `@ignore` is now in the contract too, and the plan leaves its values alone, also when `@ignore` was added after the last migration. `contract emit` refuses such a field where two models share a collection (`PSL.PRISMA6_MONGO_IGNORED_FIELD_IN_SHARED_COLLECTION`) or where its type is misspelled. Prisma 6 refuses both, too, so correct the schema.

### Before you sign

`prisma db sign` does not look at the documents. If the documents hold a field under another name or type than the schema says, signing and `prisma db verify` still succeed, and the application reads the field as missing or fails to read it. Signing also replaces the saved copy of the contract, which could have shown the difference.

So see what changed first:

1. **Find the contract that the database is signed with.** `prisma db verify` names its hash. If `contract.json` is committed, `git log --oneline -S <signed hash> -- <contract.json>` lists the commits, and the oldest one holds it: `git show <commit>:<contract.json>`. In a shallow clone, run `git fetch --unshallow` first. The migrations folder may have it, too, in `snapshots/<signed hash>/contract.json`. If you find neither, check the documents of every collection in step 3.
2. **Compare the two,** with their keys sorted, because the saved copy has another order: `diff <(jq -S . <old>) <(jq -S . <new>)`. A contract that 8.0.1 wrote has no `documentShapes`, so compare the models under `domain`. Check the documents for every difference in a collection's name or in what a stored field says (name, type, list or not, `nullable`, `elementNullable`, enum values), and for every difference that you can't explain.
3. **If there is such a difference, check that the documents fit the new contract.** No Prisma command does that for you. Count the documents that still have the old name, such as `db.posts.countDocuments({ title: { $exists: true } })` in `mongosh`, and look at some for a changed type. For a field that is now required, count the documents without a value, such as `db.posts.countDocuments({ title: null })`, which finds a missing field and `null`.
4. **If the documents fit, run `prisma db sign`.** If they don't, or you can't tell, don't sign, because that would hide the difference. Tell the user which fields differ, and let them decide whether to change the documents or the schema.

### Branches with a migration of their own

1. Merge the upgrade into the branch. If `contract.json` or `contract.d.ts` conflicts, take either side, because step 3 writes both again. If `migrations/app/refs/db.json` conflicts, keep the branch's side: step 5 moves it.
2. Look at `from` and `to` in the `migration.json` of the branch's own migration. If they are the same, it changed only data. Otherwise it changed the contract, too. Then delete the migration's folder. If its `migration.ts` has code written by hand, keep a copy first.
3. Run `prisma contract emit`.
4. Run `prisma migration plan --from <folder name of the document-shapes migration> --name <name>`. Unless the deleted migration changed only data, put the code you kept into the new `migration.ts`. Then run `node <new migration folder>/migration.ts`, which writes `ops.json` again, and commit all of it. Always give `--from`. Without it the plan starts where the `db` ref points: it stops with `MIGRATION.HASH_NOT_IN_GRAPH` if that is the end of the deleted migration, and goes around the document-shapes migration if that is an older contract. `prisma migration plan` ends by advising `prisma db update --advance-ref db`. Do not run that yet: step 5 says when.
   - **If the deleted migration changed only data,** don't put its code into the planned migration. After the plan, also if it reports no changes, write the code as a migration of its own, as § *Workflow — Author a migration by hand* in `references/migrations.md` of the `prisma-8` skill says. It needs a ref, or `prisma db migrate` never runs it. But keep its `invariantId`, although that section asks for a new one: with a new one, a database that has run the deleted migration changes its data twice. If it had none, no `prisma db migrate` has run it, so give it a new one. The code now runs after the planned migration. If that already makes part of the change, such as a rename, take this part out of the code, and let the rest use the new names. If nothing is left, write no such migration, and take the deleted migration's `invariantId` out of the ref with `prisma migration ref invariant delete <ref> <id>`.
   - **If it changed the contract, too, and the plan reports no changes,** `main` already has that change. Ask the user whether a database has run the deleted migration before you write its data change again.
5. Bring your development database to the new contract:
   - **It has not run the deleted migration, or that migration changed only data:** run `prisma db migrate`. If you wrote a migration that changes only data, run `prisma db migrate --to <ref>` for it.
   - **It has run it, and it changed the contract, too:** `prisma db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. Run `prisma db update --dry-run` and read the plan, which normally has no operations but the "Update validator" of `mongo-number-fields` and `mongo-time-patterns`. Then run `prisma db update --advance-ref db`. The database keeps its documents, and `prisma db migrate` works again. If the plan drops or removes anything, such as a field, do not run `db update`. Use a new development database instead: change the connection in the project's configuration, such as `DATABASE_URL`, to a new, empty database, and run `prisma db migrate`. Do not pass the new database with `--db`, because that leaves the `db` ref where it is, and the next `prisma migration plan` stops. Leave the old database as it is until the user has decided what to do with it.

If you wrote a migration that changes only data, each deployment has to run `prisma db migrate --to <ref>`, too. Otherwise it skips the migration.

A shared database that has run a deleted migration that changed the contract, too, stops in the same way at its next deployment. Do not change it yourself: tell the user, and follow the advice in the error, which depends on what the database allows.

### Going back

Look at the operations of the upgrade's migration first. Restoring files and signing do not change documents back. If the upgrade renamed a field or changed values, the earlier version of the application does not find them, so tell the user which changes have to be reversed in the documents, and let them decide.

Then restore the project's files, and with the earlier release bring back each database that has the new contract. Run `prisma db sign` first. If the upgrade changed no validator, that is all.

If it refuses because a validator differs, the database still has the validator of this release. If another program sets the validators, have it put the earlier ones back, and sign again. Otherwise run `prisma db update --dry-run` and read the plan. If it has anything but "Update validator", stop and ask the user. If not, run `prisma db update`, which puts the earlier validators back and signs the database.

`prisma db update` stops with `MIGRATION.PRECHECK_FAILED` if a document holds a number that the earlier validator refuses, because another program has stored it since the upgrade. The error names the field and a query that finds all such documents. Convert the numbers to the type that Prisma writes, then run the command again. For an `Int` field `age` of `users`, this does it in `mongosh`. Use `$toLong` for a `BigInt`, and `$toDouble` for a `Float`:

```js
db.users.updateMany({ age: { $type: 'number' } }, [{ $set: { age: { $toInt: '$age' } } }])
```

That fails on a list, so convert each element of one, such as of a list `scores`:

```js
db.users.updateMany({ scores: { $type: 'number' } }, [{ $set: { scores: { $map: { input: '$scores', in: { $toInt: '$$this' } } } } }])
```

**If `prisma db sign` stops with `MIGRATION.CHANGE_POLICY_FORBIDS`,** the database allows only migrations, and `prisma db update` is refused, too. Then the person responsible for the database does this:

1. Convert the numbers as above. This query finds the documents that hold one, and has to return 0 afterwards. Take `<jsonSchema>` from the collection's `validator` in the restored `contract.json`: `db.users.countDocuments({ $nor: [{ $jsonSchema: <jsonSchema> }] })`.
2. Put the earlier validator back, for each collection whose validator the upgrade changed: `db.runCommand({ collMod: 'users', validator: { $jsonSchema: <jsonSchema> } })`.
3. Run `prisma db sign --force`. It still checks that the database matches the contract, and it keeps the policy. Use `--force` only for going back, not for the upgrade.
