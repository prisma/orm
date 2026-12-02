# User-facing messages this pull request adds or changes

Examples use the pull request's cases: model `Account` removed and `Person` added with `@@map("accounts")`; field `User.nick` removed and `User.alias` added on column `n`; enum value `Status.CANCELLED` removed and `Status.VOIDED` added, both with the stored value `"cancelled"`, used by the required field `Task.status`. Commands are shown as `prisma`.

## Terms, the same in every message

- The user's change is "your contract" in a question ("Your contract removes … and adds …") and "your change" when the reason is that the structure stays as it was.
- "change", never "operation", for "additive", "widening" and "destructive".
- Which databases, when the structure does not change: the reason first, "Your change needs nothing in the database's structure to change, so …", then "the databases whose structure already matches your contract" in full once per message, then "those databases".
- Which databases, in a family refusal, where the rename it offers may change the structure: "pass that rename, then, in each database you run it against, …".
- The snapshot: "an earlier version of your contract that db update compares your contract with" for the snapshot of the database's contract (4.1), "an earlier version of your contract that describes the same database structure, which db update compares your contract with" for a kept one (3.1, 3.2), and "the contract snapshot of this run's contract" when it is the contract this run applied (3.5). No message calls the contract a run applied "the previous version".
- The deleted thing, the same in every message about one answer: "the rows of model "Account"", "the values of field "User.nick"", "enum value "Status.CANCELLED"".
- Names: an object that belongs to a table is named bare, with its table separately ("constraint "posts_author_n_fkey" on table "ext.posts"", "row-level security policy "audit_read" on table "audit""); a view as the user types it ("view "ext.user_names"").
- Places: the CLI says "stored in the same place as "Account"" and names no table or column. The SQL family's refusals say "stored in the same column, "n"" or "stored in the same table, "accounts"", and name columns and tables.
- Enum values: "enum value "Status.CANCELLED"" for the member, the stored value as `"cancelled"`. A message names the field that uses the enum ("Task.status") when one field does, else "the fields that use "Status"". It offers "or to no value" only for an optional field.
- "if", never "while", for a condition.
- Commands: the CLI prints the invocation it was run with (`prisma` here, with `--config` and `--db`). The SQL family names commands in backticks with no binary and no `{bin}` (`db update --delete User.nick`, "such as `db update` or `migration plan`"), since it knows neither the binary nor the run's `--config` and `--db`.
- No "plan" (except `migration plan`), "planner", "resolve", "storage", "subject" or "contract space" ("extension "ext"").

## 1. The question `db update` and `migration plan` ask

`plan-questions.ts`, `reusedPlace` (which takes the new object from `newInItsPlace`, as `DeletedSubject.added` does, a removed variant with no variant to rename to included), `newFieldDeleting`, `enumValueDeleting` and `reusedPlaceQuestion`.

Model:
> Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person". Deleting deletes them, so "Person" starts empty.

Field (lead): "Your contract removes field "User.nick" and adds field "User.alias", stored in the same place as "User.nick", so the values of "User.nick" are still there. Renaming keeps them as values of "User.alias"." Then the one sentence that is true for the new field:

- Optional: "Deleting deletes them, so "User.alias" starts empty, or with its default if it has one."
- Required, and the plan gives a temporary value: "Deleting deletes them. "User.alias" is required, so db update fills it with an empty string in every row, which you then replace with real values." The value is named in words (`''` an empty string, `'{}'` an empty list, a number or boolean as itself, else "the value 'epoch'"); under `migration plan` it says "the migration fills it".
- Required, with a `--backfill` under `migration plan`: "Deleting deletes them, and "User.alias" gets the values you write for its backfill in migration.ts."
- Required otherwise (it has a default, or it is an enum, unique or foreign-key column, which can be added only to an empty table): "Deleting deletes them. "User.alias" is required, so each row takes its default, if the field has one that every row can hold. If not, and "User" has rows, the migration stops before changing anything."

Enum value (lead): "Your contract removes enum value "Status.CANCELLED" and adds enum value "Status.VOIDED" with the same stored value, "cancelled". Renaming makes the rows that hold "cancelled" read as "Status.VOIDED"." Then:

- Required field: "Deleting works only once no row holds "cancelled": "Task.status" is required, so until then the migration stops before changing anything."
- Optional field: "Deleting clears "cancelled" from "Task.status" in those rows."
- List field: "Deleting removes "cancelled" from the list in "Task.tags" in those rows."
- Several fields, or none: "Deleting clears "cancelled" from the fields that use "Status" in those rows. For a required one of those fields, deleting works only once no row holds "cancelled" in it: until then the migration stops before changing anything."

Removed variant whose base has no new variant, with one new model stored where it was (`Bug` removed, `Defect` in table `bug`):
> Your contract removes model "Bug" and adds model "Defect", stored in the same place as "Bug", so the rows of "Bug" are still there. "Bug" is a variant of "Task" and "Defect" is not, so a rename cannot keep them as rows of "Defect". Deleting deletes them, so "Defect" starts empty. Deleting runs these operations:

With several operations, the deleting sentence is followed by "Deleting runs these operations:" and a list. Under `migration plan` when the structure does not change, the deleting sentence is left out and the route in 1.2 follows.

### 1.1 Note on the first question of a round, when the structure does not change

`storage-contract.ts`, `SHARED_SNAPSHOT_ANSWER`. `db update` only: `migration plan` never passes it.
> Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.

### 1.2 `migration plan` when the structure does not change: why there is no delete, and the route

`migration-plan.ts`, `sameStorageDelete`. Each is printed on its own, as lines.

Model:
> migration plan cannot offer to delete the rows of model "Account": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To delete the rows instead:
> 1. Delete them by hand in each of those databases.
> 2. Answer with `--rename Account:Person`. With the rows gone, the rename has the same result as a delete, and the answer counts for all of those databases.
> Or, in place of step 2, run `prisma db update --delete Account` against one of those databases.

Field:
> migration plan cannot offer to delete the values of field "User.nick": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To give "User.alias" values of its own instead:
> 1. Set them by hand in each of those databases. Until you do, "User.alias" holds the values of "User.nick".
> 2. Answer with `--rename User.nick:User.alias`. The answer counts for all of those databases.

Enum value, required field:
> migration plan cannot offer to delete enum value "Status.CANCELLED": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract. To stop using "cancelled" instead:
> 1. In each of those databases, change "Task.status" by hand in every row that holds "cancelled". Set it to another of the stored values of "Status". "Status.VOIDED" will not do, because it also stores "cancelled".
> 2. Answer with `--rename Status.CANCELLED:Status.VOIDED`. With no row holding "cancelled", the rename has the same result as a delete, and the answer counts for all of those databases.
> Or, in place of step 2, run `prisma db update --delete Status.CANCELLED` against one of those databases.

Step 1 for an optional field ends "Set it to another of the stored values of "Status", or to no value."; for a list field, "change "Task.tags" by hand in every row that holds "cancelled". Remove "cancelled" from the list, or change it to another of the stored values of "Status""; for several fields, "change the fields that use "Status" by hand in every row that holds "cancelled". Set each to another of the stored values of "Status", or to no value where the field is optional".

### 1.3 Rows in other tables that reference deleted rows

Postgres `referencedRowsAdvice` (unchanged):
> Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".

SQLite `referencedRowsAdvice` (unchanged):
> Rows of "orders" may reference rows of "accounts". SQLite migrations run with foreign keys off, so the migration would delete the rows of "accounts", leave the rows of "orders" that reference them, and then fail its foreign key check. Before it runs, delete those rows of "orders" or point them at other rows. If you delete the rows of "accounts" by hand with foreign keys on, SQLite applies each foreign key's ON DELETE to the rows of "orders".

## 2. Refusals while planning (`MIGRATION.PLANNING_FAILED`)

### 2.1 `migration plan`: a change no question covers, when the structure does not change

`migration-plan.ts`, `sameStorageRefusal`. The change is the operations' labels, which the target writes.

Summary, for the rows of a removed variant with no new variant (the label lower-cased):
> Cannot write a migration to delete the rows of "task" that hold value "bug" in column "type": your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract

Why, when the route has a `--delete` (the deleted model's name):
> Delete the rows of "task" that hold value "bug" in column "type" by hand instead, in each database whose structure already matches your contract. Then run `prisma db update --delete Bug` against one of those databases: db update records the deletion for all of them and will not ask about it again.

Why, with no `--delete`, for a data change left once the questions are answered: "… Then run `prisma db update` against one of those databases: db update records the change for all of them." No known contract reaches this form: renaming a key of a value object, the nearest data change, changes the storage hash, since a value object is a storage entity. It stays as a defensive check, tested with a scripted operation. A table name follows `--delete` only for data no model stores, where `--delete` takes the table's name.

### 2.2 Dropping the reused column, refused because the command allows only some changes

`statement-planning.ts`, `planReusedColumn`.

Summary: `Cannot drop column "users"."n": this command allows only "additive" and "widening" changes`
> Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" means dropping the column and adding it again, which is a "destructive" change. To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`, which needs no "destructive" change. To let them go, make the change with a command that allows "destructive" changes, such as `db update` or `migration plan`.

### 2.3 Dropping the reused column breaks objects that use it

`#dependentsRefusal`. Each `why` opens "Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" would drop column "n"." and ends "To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`. To give "User.alias" its own values, pass that rename, then, in each database you run it against, change the values of column "n" yourself."

- Lost trigger: "Dropping column "n" also drops trigger "users_audit" on table "users", and your contract does not create it again." Summary: `… trigger "users_audit" on table "users" would be dropped with it, and your contract does not create it again`.
- Object of a table the contract does not manage: "Dropping column "n" means dropping row-level security policy "audit_read" on table "audit" first, and your contract does not create it again." Summary: `… row-level security policy "audit_read" on table "audit" uses it, and the contract does not declare table "audit"`.
- Blocking object: "Constraint "posts_author_n_fkey" on table "ext.posts" uses column "n", so dropping the column would fail. Drop or change "posts_author_n_fkey" first." A view: "View "ext.user_names" uses column "n", … Drop or change "ext.user_names" first." PostgreSQL reads each object's name as the user types it and, for an object that belongs to a table, that table.
- Policy of a table the database does not show (Postgres): summary `… row-level security policy "posts_read" on table "posts" uses it, and the database does not show that table to the role db update connects as, so "posts_read" would stop the drop`.
- Broken trigger: "Dropping column "n" would succeed and leave trigger "logs_touch" not working."
- Extension: summary `… extension "ext" may add objects that use it`; why, after the lead: "migration plan cannot see the objects extension "ext" adds to the database, so it cannot tell whether dropping column "n" breaks them. Run `db update --delete User.nick` against a database instead, where they can be seen." then the routes.

### 2.4 Reused column is a primary key or is referenced

`keyedColumnRefused`. Summary: `Cannot drop column "users"."id": it is the primary key of table "users", and column "author_id" of table "posts" refers to it`.
> Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. "id" is the primary key of table "users", and column "author_id" of table "posts" refers to it, so column "id" cannot be dropped. To keep the values for "User.userId", pass `--rename User.id:User.userId`. To give "User.userId" its own values, pass that rename, then, in each database you run it against, make these changes yourself, in this order: drop the foreign key of column "author_id" of table "posts", give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change.

That route (PostgreSQL) is for a foreign key with no update action, which a contract gets when it names none, and for restrict. For set null or set default the reason sentence reads "Left in place, that foreign key would overwrite the references when column "id" changes." When every foreign key that refers to the column cascades on update: "…, give column "id" its new values yourself; the foreign key of column "author_id" of table "posts" cascades the new values to that column." The action is read from the contract the rename applies; a foreign key that contract removes is left out of the route.

Several foreign keys (PostgreSQL), `posts.author_id` and `comments.author_id`: "drop the foreign keys of column "author_id" of table "posts" and column "author_id" of table "comments", give column "id" its new values, set column "author_id" of table "posts" and column "author_id" of table "comments" to the new value of the row each referred to, and add those foreign keys again. While those foreign keys are in place, they stop either value change." Set null beside restrict: "Left in place, those foreign keys would stop the changes or overwrite the references when column "id" changes." A cascading key beside a blocking one: the route covers the blocking key only and ends "The foreign key of column "author_id" of table "posts" cascades the new values to that column."

SQLite cannot drop a foreign key or add one without rebuilding the table, so the SQLite target supplies the statements that turn foreign key checks off and on again and list the rows that refer to no row, with one caveat (`foreignKeyChecksOffByHand`); the family writes every sentence around them:
> … make these changes yourself, in this order: turn foreign key checks off with `PRAGMA foreign_keys = OFF`, give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, turn them on again with `PRAGMA foreign_keys = ON`, and run `PRAGMA foreign_key_check`, which lists every row that refers to no row. With foreign key checks on, that foreign key stops either value change. SQLite starts each connection with foreign key checks off, and ignores `PRAGMA foreign_keys` inside a transaction.

On SQLite every referring column is set by hand, a cascading one too, and the text says why: "With foreign key checks off, the foreign key of column "author_id" of table "posts" cascades nothing, so its column is set too." When every key cascades: "with foreign key checks on (`PRAGMA foreign_keys = ON`), give column "id" its new values yourself; the foreign key of … cascades the new values to that column. SQLite starts each connection …".

The route is followed after the run, so it names each referring table and column by the name the change gives it: when the same change maps `Post.authorId` to `writer_id` and `Post` to `articles`, it reads "drop the foreign key of column "writer_id" of table "articles", …". The sentence before it describes the database as it is, so it keeps "Column "author_id" of table "posts" refers to column "id"".

Referenced only: "Column "author_id" of table "posts" refers to column "id", so column "id" cannot be dropped." Primary key only: "… so column "id" cannot be dropped", and "then, in each database you run it against, change the values in column "id" yourself".

### 2.5 Deleting the removed model's rows, refused because the command allows only some changes

`stored-rewrites.ts`, `reusedTableRefused`.

Summary: `Cannot delete the rows of model "Account": this command allows only "additive" and "widening" changes`
> Your contract removes model "Account" and adds model "Person", stored in the same table, "accounts". The rows of "Account" are still there. Deleting those rows is a "destructive" change. To keep them as rows of "Person", pass `--rename Account:Person`, which needs no "destructive" change. To let them go, make the change with a command that allows "destructive" changes, such as `db update` or `migration plan`.

## 3. After `db init`, `db update`, `db sign`

### 3.1 Contract snapshot kept because questions are unanswered

`storage-contract.ts`, `keptSnapshotWarning`. Shown by `db init` and `db update` after runs that changed the structure, and by `db sign`, so it says nothing about the run's own change:
> This run kept the contract snapshot in migrations/snapshots/<hash>/, an earlier version of your contract that describes the same database structure, which db update compares your contract with. The comparison raises questions this run did not answer. The next db update against a database whose structure matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.

### 3.2 Contract snapshot kept because the run could not tell

`cannotTellWarning`:
> This run kept the contract snapshot in migrations/snapshots/<hash>/, an earlier version of your contract that describes the same database structure, which db update compares your contract with. This run could not tell whether the comparison raises questions: <reason>. If it does, the next db update against a database whose structure matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.

### 3.3 Unreadable snapshot kept

`unreadableSnapshotWarning`:
> Kept the contract snapshot migrations/snapshots/<hash>/contract.json, which this run cannot read: <reason>. Without a readable snapshot, db update cannot tell when your contract removes a model, field or enum value and adds a new one in the same place. It would not ask what to do with the data already there, and the app would read that data as belonging to the new one. <advice, as 4.2>

### 3.4 `db update --delete` when the structure does not change

`deleted-data.ts`, `unchangedStorageDeleteWarning`, from the record `db update` returns of what each `--delete` deleted (the subject, the new object stored in its place, whether a new field may hold no value, and an enum value's stored value):
> Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share this run's answer: db update will not ask this question on any of them again. In each of those databases that still holds rows of "Account", delete those rows by hand. The database this run changed needs nothing more.

Field: "… In each of those databases that still holds values of "User.nick", clear them or set them to what "User.alias" should hold." for an optional new field; "…, set them to what "User.alias" should hold." for a required one.

Enum value: "… In each of those databases, change "Task.status" by hand in every row that holds "cancelled". Set it to another of the stored values of "Status". "Status.VOIDED" will not do, because it also stores "cancelled"." (", or to no value" for an optional field.)

Several answers:
> Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share this run's answers: db update will not ask these questions on any of them again. In each of those databases that still holds data this run deleted, make these changes by hand. Change "Task.status" in every row that holds "cancelled". Set it to another of the stored values of "Status". "Status.VOIDED" will not do, because it also stores "cancelled". Delete the rows of model "Account". Set the values of field "User.nick" to what "User.alias" should hold. The database this run changed needs nothing more.

### 3.5 `MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`

`record-applied-contract.ts`. Summary: `Database updated, but the contract snapshot migrations/snapshots/<hash>/contract.json was not written`.

No answer:
> Could not write it: <reason>. The next db update needs the contract snapshot of this run's contract, for example to know what a --rename renames.

With an answer:
> Could not write it: <reason>. This run's answer (delete the rows of model "Account") is therefore not recorded, and the next db update against one of the databases whose structure already matches your contract asks again. The command below gives the same answer. Its --delete also deletes rows of "Person" the app has written since this run, so run it before the app writes more.

Field: "Its --delete also deletes values of "User.alias" the app has written since this run, so run it before the app writes more." Enum value: "Its --delete acts again on every row that holds "cancelled", including rows the app has written since this run, so run it before the app writes more." With no new object in the place (a namespace's model): "… also deletes anything the app has written since this run where "billing.Invoice" was stored …". Several deletes:
> Could not write it: <reason>. This run's answers (delete the rows of model "Account" and delete the values of field "User.nick") are therefore not recorded, and the next db update against one of the databases whose structure already matches your contract asks again. The command below gives the same answers. Its --delete Account also deletes rows of "Person" the app has written since this run. Its --delete User.nick also deletes values of "User.alias" the app has written since this run. So run it before the app writes more.

### 3.6 Advice after `db update` stops on rows a required field has no value for

`runner-failure-advice.ts`, `dbUpdateRowsWithoutValueAdvice`: the `migration plan` it gives repeats what the run consented to before the backfill: its flags, the answers given at the prompt and those a data protection policy gave. So following it does not ask again: "Plan it with `prisma migration plan --from db --delete User.nick --backfill User.alias`, …". It leaves out `--allow`, which `migration plan` does not take; so do the other three `migration plan` routes that repeat a run's statements (rows holding a removed enum value, rows failing a check, keeping data with the target's edits).

## 4. Refusals about the contract snapshot

### 4.1 `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`

`cli-errors.ts`. Raised by `db update` only. Summary: `Cannot update the database: the contract snapshot in migrations/snapshots/<hash>/ cannot be read`.
> The contract snapshot migrations/snapshots/<hash>/contract.json, an earlier version of your contract that db update compares your contract with, cannot be read: <reason>. Without a readable snapshot, db update cannot tell when your contract removes a model, field or enum value and adds a new one in the same place. It would not ask what to do with the data already there, and the app would read that data as belonging to the new one.

### 4.2 Its advice, and the cost of deleting the folder

No fix from the cause (fix, and the second next action word for word from "If"):
> Restore it from version control, then run db update so it compares your contract with the restored snapshot. If no good copy exists, delete the folder migrations/snapshots/<hash>. That loses the snapshot: a ref, or migration plan --from, that names the contract in it would then find nothing, and db update could not tell when your contract removes a model, field or enum value and adds a new one in the same place.

With the cause's fix (the last next action is the second sentence):
> <fix> Deleting the folder migrations/snapshots/<hash>, by that fix or by hand, loses the snapshot: a ref, or migration plan --from, that names the contract in it would then find nothing, and db update could not tell when your contract removes a model, field or enum value and adds a new one in the same place.

The same advice follows the warning in 3.3, which is why it names db update and why to run it.

## 5. Unchanged

Operation labels ("Delete every row of "accounts"", "Recreate table users without column n", "Delete the rows of "task" that hold value "epic" in column "kind""), the Postgres row-level security precheck, the enum rename advice, the variant rename, table-swap and `@@control` refusals, and `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`. Main's `#emit` rename refusals keep their text but now write commands as the family does elsewhere: "such as `db update` or `migration plan`".
