---
changes:
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `collections: { Bug: BugCollection }` is a type error, and creating a client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Move methods that use only base fields to a class for the base model, and turn methods that use the variant's own fields into fragments made with `db.orm.public.Bug.fragment(...)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])collections\s*:'
  - id: collection-classes-takes-contract
    summary: |
      `CollectionClasses` from `@prisma/orm-family-sql/orm-client` now takes the contract type as its type argument, `CollectionClasses<TContract>`, so that a client's `collections` option refuses a variant model's key. A client that declares `TCollections extends CollectionClasses` writes `TCollections extends CollectionClasses<TContract>`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])CollectionClasses(?![\w$]|\s*<)'
---

## `variant-collection-class-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `collections` option passed to a SQL client or to `orm()`. For each key, check in the contract source whether the model is a variant: its `model` block in `schema.prisma` has `@@base(Base, "value")`. Skip keys whose model has no `@@base`.

For each key that names a variant, remove it from `collections` and sort the class's methods by the fields they use:

- A method that uses only the base model's fields (those of the model named in `@@base`) moves to a class for the base model, registered under the base model's name. A class's methods are gone after `variant(value)`, so call the method before it, as for a class method `titled(...)` of your own: `db.orm.public.Task.titled('Crash').variant('bug')`.
- A method that uses a field only the variant declares, such as `severity` on `Bug`, does not compile on the base model's class. Turn it into a fragment made from the variant's collection and apply it with `with`: `const critical = db.orm.public.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }))`, then `db.orm.public.Bug.with(critical).all()`. A method that takes arguments becomes a function that returns a fragment.

Run the tests that cover these calls afterwards.

## `collection-classes-takes-contract`

In every file matched by `detection`, replace each `CollectionClasses` used as a type without a type argument with `CollectionClasses<TContract>`, where `TContract` is the contract type parameter declared beside it, such as in `<TContract extends Contract<SqlStorage>, TCollections extends CollectionClasses<TContract> = NoCollectionClasses>`. Leave the import of `CollectionClasses` as it is. Then run the extension's typecheck.
