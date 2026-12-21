---
changes:
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `postgres({ contract, url, collections: { Bug: BugCollection } })` is a type error, and creating the client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Register the class for the base model and reach the variant with `variant(value)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])collections\s*:'
---

## `variant-collection-class-refused`

In every file matched by `detection`, find each `collections` option passed to a SQL client (`postgres()`, `postgresServerless()`, `mysql()`, `mariadb()`, `sqlite()`, `supabase()`) or to `orm()`. For each key, check in the contract source whether the model is a variant: its `model` block in `schema.prisma` has `@@base(Base, "value")`. Skip keys whose model has no `@@base`.

For each key that names a variant:

1. Remove the key from `collections`.
2. Find the code that calls the class's methods on the variant's collection, such as `db.orm.public.Bug.open()`. Move those methods to a class for the base model (`class TaskCollection extends Collection<Contract, 'Task'>`), registered as `collections: { Task: TaskCollection }`, or turn each into a function that takes the collection.
3. Methods on the base model's class are gone after `variant(value)`, so call a filtering method before it, such as `db.orm.public.Task.open().variant('bug')`, or pass the narrowed collection to a function.

Run the tests that cover these calls afterwards.
