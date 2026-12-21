---
changes:
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `collections: { Bug: BugCollection }` is a type error, and creating a client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Register the class for the base model and reach the variant with `variant(value)`.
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

For each key that names a variant, remove it from `collections`, move the class's methods to a class for the base model registered under the base model's name, and call them before `variant(value)`, since a class's methods are gone after it. Run the tests that cover these calls afterwards.

## `collection-classes-takes-contract`

In every file matched by `detection`, replace each `CollectionClasses` used as a type without a type argument with `CollectionClasses<TContract>`, where `TContract` is the contract type parameter declared beside it, such as in `<TContract extends Contract<SqlStorage>, TCollections extends CollectionClasses<TContract> = NoCollectionClasses>`. Leave the import of `CollectionClasses` as it is. Then run the extension's typecheck.
