# Spike — the callback form on a relation's `update` and `updateAll`

**Date:** 2026-12-01. **Slice:** [`nested-update-callback`](../slices/nested-update-callback/spec.md). **Base:** `7203ec41c55a4`.

A prototype was built in the worktree, measured, and removed. Everything below was measured on it unless marked otherwise. The prototype needed no cast and `pnpm lint:ratchets` reported `no-bare-cast delta=0`.

## What was prototyped

- `SingleRowRelationMutator.update` and `FilteredRelationMutator.updateAll` gained a type parameter `Values` and a `data` parameter that is the object form or a callback.
- The mutator in `relation-mutator.ts` stores a callback in the descriptor unchanged and copies an object as before. `isRelationMutationDescriptor` accepts a function as the `data` of an `update` descriptor.
- In `nested-mutations.ts`, `addLinkedRowWrite` and `addFilteredWrite` call a callback with the related model's accessor and callback tools before `updateValuesOf`.

## Two changes the first design needed

1. **A relation the record holds the key for accepted any function.** For such a relation (`Post.author`, `User.invitedBy`) `ParentLinkFields` is `never`, and `{ readonly [K in never]?: never }` is `{}`. An intersection with `{}` is not checked as a type whose properties are all optional, so the object branch of the union accepted every function, `Values` was not inferred and the callback's result was not checked: `author.update((u) => ({ name: u.invitedById }))` compiled. The committed tree has the same gap in the object form: `const x: RelationMutationUpdateAllData<Contract, 'Post', never, 'public'> = () => 1` compiles. With `[ParentLinkFields] extends [never] ? unknown : { readonly [K in ParentLinkFields]?: never }` the callback is checked.
2. **The message for the parent link.** `ExactUpdateValues<…> & { readonly [K in ParentLinkFields]?: never }` reports "The intersection '…' was reduced to 'never' because property 'userId' has conflicting types in some constituents". `& { [K in Extract<keyof Values, ParentLinkFields>]: never }` reports "Type '{ userId: number; }' is not assignable to type '{ userId: never; }'", the message an unknown key gets.

## Types

- `Values` is inferred through `MutationUpdateInput<Contract, 'User'>` for `posts.updateAll`, `posts.where().updateAll`, `posts.where().update` (one-to-many), `profile.update` (one-to-one, the related row holds the key), `invitedBy.update` and `Post.author.update` (the record holds the key) and `tags.where().updateAll` (many-to-many).
- `RelationMutator[…]['update']` and `['updateAll']`, read through indexed access inside a conditional type, stay generic.
- Every error is `TS2345`, reported on the callback argument, and ends with the property and the reason.

| Returned object | Result |
|---|---|
| a plain value, a column of the same codec, `fns.raw` with the field's codec | compiles |
| `() => ({})`, a block body with `return` | compiles |
| a column of another codec, `fns.raw` with another codec | error: `Type '"pg/int4@1"' is not assignable to type '"pg/text@1"'` |
| a nullable expression for a non-null field | error: `Type 'true' is not assignable to type 'false'` |
| a column of another enum | error: `Type '"x"' is not assignable to type '"a" \| "b"'` |
| an unknown key, alone or beside a valid one | error: `… is not assignable to type '{ nope: never; }'` |
| the parent link, by a plain value or an expression, in `update` and `updateAll` | error: `… is not assignable to type '{ userId: never; }'` |
| the discriminator | error: the intersection is reduced to `never` because of property `type` |
| a relation callback as a value | error: `… is not assignable to type 'never'` |
| a wrong plain value, `null` for a non-null field | error |

- Every existing type test of the package passes unchanged. The repo-wide `pnpm typecheck --continue` has no new `error TS`; `prisma7-adoption#typecheck` fails on the clean tree too, on a Prisma 7 engine download.
- The object form keeps every error at the same line and column. Four messages change wording: the parent link says `'undefined'` where it said `'never'`; an excess property names the union of the object form and the callback; `{ title: null }` says `'string | undefined'` where it said `'string'`; the discriminator's chain has one more level.
- Peak memory of the package typecheck rose from 1.50 GB to 1.51 GB.

## Variants

- After `variant(v).where(…)`, the callback's first argument has the variant's fields. For `variant(v).updateAll(cb)` and `variant(v).update(cb)` without `where` it had the base model's fields only, because `VariantRelationMutator` picks `updateAll` and `update` from the mutator of the base model. Declaring both on `VariantRelationMutator` with `VariantValue` fixes it and breaks no test.
- At run time the accessor has the variant's fields in both forms.
- Setting a field of the variant is a compile error in every form, and `ORM.FIELD_UNKNOWN` at run time.
- A field a variant keeps in the base table is typed nullable, so `title: bug.severity` is refused for a non-null `title`.

## Run time

Rendered on PGlite:

```sql
-- one-to-many updateAll
UPDATE "public"."posts" SET "title" = "posts"."title", "views" = "posts"."views" + 100 WHERE ("posts"."views" = $1 AND "posts"."user_id" = $2)
-- update of one row of a to-many relation
UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."views" WHERE ("posts"."id" = $2 AND "posts"."id" = $3 AND "posts"."user_id" = $4)
-- many-to-many updateAll
UPDATE "public"."tags" SET "name" = upper("tags"."name") WHERE ("tags"."name" = $1 AND "tags"."id" IN (SELECT "user_tags"."tag_id" AS "tag_id" FROM "public"."user_tags" WHERE "user_tags"."user_id" = $2))
-- one-to-one, the related row holds the key
UPDATE "public"."profiles" SET "bio" = "profiles"."bio" WHERE ("profiles"."id" = $1 AND "profiles"."user_id" = $2)
-- the record holds the key, on a self-relation
UPDATE "public"."users" SET "name" = "users"."email" WHERE ("users"."id" = $1 AND "users"."id" IN (SELECT "users_2"."invited_by_id" … FROM "public"."users" AS "users_2" WHERE "users_2"."id" = $2))
```

The same shapes ran on SQLite and the stored rows were as expected. A column reference from the accessor always uses the alias of the `UPDATE`'s own table, also on a self-relation and with a junction table.

- **When the callback runs.** Once per descriptor, after the top-level `update(...)` has returned, when the call is executed. An error thrown inside it rejects the promise `update()` returns with that same error, and no statement is sent. An error thrown inside the relation callback itself behaves the same way today.
- **Refusals, reached through a cast.** The parent link set by a plain value or an expression: `ORM.ARGUMENT_INVALID` (`problem: 'parent-link-column'`) for `updateAll` and `update`, from the existing check. The discriminator: `ORM.FIELD_IMMUTABLE`. An unknown field: `ORM.FIELD_UNKNOWN`.
- **Order and update defaults.** Assignments keep the returned order and update defaults follow them: `{ title: p.title, id: p.views }` gives `SET "title" = "posts"."title", "id" = "posts"."views", "views" = $1`.
- **A callback that returns `{}`.** No statement is added, for `updateAll` and for `update`.
- **Without `db.returning`.** A nested `update` or `updateAll` whose callback sets a key column of the related model by an expression runs; it is not refused as the top-level `updateAll` is. Measured in unit tests and on SQLite with a contract that does not require `db.returning`. Not confirmed: the reason is assumed to be that `Update.checkIfCanRun` refuses only when another statement reads the updated key, and a nested update returns a count.
- **Other readers of the descriptor's `data`.** None besides the two `updateValuesOf` calls, the descriptor guard and the copies in `relation-mutator.ts`.

## Not measured

- MySQL and MariaDB. No container was started.
- `pnpm api:update`. The public API record of `@prisma/orm-family-sql` holds the signatures of `FilteredRelationMutator.updateAll`, `SingleRowRelationMutator.update` and the `data` member of the two descriptors.

## Size

The prototype changed 93 lines and removed 19 in three source files: `types.ts` 58, `nested-mutations.ts` 33, `relation-mutator.ts` 21.

## The prototype's source diff

```diff
--- a/packages/3-extensions/sql-orm-client/src/relation-mutator.ts
+++ b/packages/3-extensions/sql-orm-client/src/relation-mutator.ts
-    updateAll(data: RelationMutationUpdateAllData<TContract, ModelName>) {
-      return { kind: 'updateAll', state: related.state, data: { ...data } };
+    updateAll(data: RelationMutationUpdateData<TContract, ModelName>) {
+      return { kind: 'updateAll', state: related.state, data: copyOf(data) };
-    update(data: RelationMutationUpdateAllData<TContract, ModelName>) {
-      return { kind: 'update', state: related.state, data: { ...data } };
+    update(data: RelationMutationUpdateData<TContract, ModelName>) {
+      return { kind: 'update', state: related.state, data: copyOf(data) };
+function copyOf<TContract extends Contract<SqlStorage>, ModelName extends string>(
+  data: RelationMutationUpdateData<TContract, ModelName>,
+): RelationMutationUpdateData<TContract, ModelName> {
+  return typeof data === 'function' ? data : { ...data };
+}
@@ export function isRelationMutationDescriptor(
-    return hasFilters(candidate.state) && isRecord(candidate.data);
+    return (
+      hasFilters(candidate.state) &&
+      (isRecord(candidate.data) || typeof candidate.data === 'function')
+    );
--- a/packages/3-extensions/sql-orm-client/src/statement-graph/nested-mutations.ts
+++ b/packages/3-extensions/sql-orm-client/src/statement-graph/nested-mutations.ts
@@ function addLinkedRowWrite(
-  const set = updateValuesOf(related, mutation.data);
+  const set = updateValuesOf(related, updateDataOf(related, mutation.data));
+function updateDataOf(
+  related: {
+    readonly context: ExecutionContext;
+    readonly state: CollectionState;
+    readonly modelName: string;
+    readonly namespaceId: string;
+  },
+  data: RelationMutationUpdateData<Contract<SqlStorage>, string>,
+): Readonly<Record<string, unknown>> {
+  if (typeof data !== 'function') {
+    return data;
+  }
+  const { context, state, modelName, namespaceId } = related;
+  const tables = withScopeCopy(state.tables);
+  return data(
+    createModelAccessor(context, namespaceId, modelName, tables, state.variantValue),
+    createModelCallbackTools(context, modelName, tables),
+  );
+}
@@ function addFilteredWrite(
-  const set = updateValuesOf(related, mutation.data);
+  const set = updateValuesOf(related, updateDataOf(related, mutation.data));
--- a/packages/3-extensions/sql-orm-client/src/types.ts
+++ b/packages/3-extensions/sql-orm-client/src/types.ts
@@ export type RelationMutationUpdateAllData<
 > = Partial<DefaultModelInputRow<TContract, ModelName, NsId>> &
-  WithoutDiscriminator<TContract, ModelName, NsId> & {
-    readonly [K in ParentLinkFields]?: never;
-  };
+  WithoutDiscriminator<TContract, ModelName, NsId> &
+  WithoutParentLink<ParentLinkFields>;
+
+type WithoutParentLink<ParentLinkFields extends string> = [ParentLinkFields] extends [never]
+  ? unknown
+  : { readonly [K in ParentLinkFields]?: never };
+
+export type RelationUpdateCallback<
+  TContract extends Contract<SqlStorage>,
+  ModelName extends string,
+  ParentLinkFields extends string = never,
+  VariantValue extends string | undefined = undefined,
+  NsId extends string = never,
+  Values = Readonly<Record<string, unknown>>,
+> = (
+  model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
+  tools: ModelCallbackTools<TContract, ModelName, NsId>,
+) => ExactUpdateValues<Values, TContract, ModelName, NsId> & {
+  [K in Extract<keyof Values, ParentLinkFields>]: never;
+};
+
+export type RelationMutationUpdateData<
+  TContract extends Contract<SqlStorage>,
+  ModelName extends string,
+  NsId extends string = never,
+> =
+  | RelationMutationUpdateAllData<TContract, ModelName, never, NsId>
+  | ((
+      model: VariantAwareModelAccessor<TContract, ModelName, undefined, NsId>,
+      tools: ModelCallbackTools<TContract, ModelName, NsId>,
+    ) => Readonly<Record<string, unknown>>);
@@ export interface RelationMutationUpdateAll<
-  readonly data: RelationMutationUpdateAllData<TContract, ModelName, never, NsId>;
+  readonly data: RelationMutationUpdateData<TContract, ModelName, NsId>;
@@ export interface RelationMutationUpdate<
-  readonly data: RelationMutationUpdateAllData<TContract, ModelName, never, NsId>;
+  readonly data: RelationMutationUpdateData<TContract, ModelName, NsId>;
@@ export interface SingleRowRelationMutator<
-  update(
-    data: RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId>,
+  update<Values>(
+    data:
+      | RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId>
+      | RelationUpdateCallback<TContract, ModelName, ParentLinkFields, VariantValue, NsId, Values>,
   ): RelationMutationUpdate<TContract, ModelName, NsId>;
@@ export interface FilteredRelationMutator<
-  updateAll(
-    data: RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId>,
+  updateAll<Values>(
+    data:
+      | RelationMutationUpdateAllData<TContract, ModelName, ParentLinkFields, NsId>
+      | RelationUpdateCallback<TContract, ModelName, ParentLinkFields, VariantValue, NsId, Values>,
   ): RelationMutationUpdateAll<TContract, ModelName, NsId>;
@@ export interface VariantRelationMutator<
-    'connect' | 'disconnect' | 'updateAll' | 'deleteAll' | 'update' | 'delete'
+    'connect' | 'disconnect' | 'deleteAll' | 'delete'
   > {
+  readonly updateAll: Writes extends 'many'
+    ? FilteredRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId>['updateAll']
+    : (data: never) => RelationMutationUpdateAll<TContract, ModelName, NsId>;
+  readonly update: Writes extends 'one'
+    ? SingleRowRelationMutator<TContract, ModelName, ParentLinkFields, VariantValue, NsId>['update']
+    : (data: never) => RelationMutationUpdate<TContract, ModelName, NsId>;
```
