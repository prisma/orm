---
changes:
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `postgres({ contract, url, collections: { Bug: BugCollection } })` is a type error, and creating the client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Move methods that use only base fields to a class for the base model, and turn methods that use the variant's own fields into fragments made with `db.orm.public.Bug.fragment(...)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])collections\s*:'
---

## `variant-collection-class-refused`

In every file matched by `detection`, find each `collections` option passed to a SQL client (`postgres()`, `postgresServerless()`, `mysql()`, `mariadb()`, `sqlite()`, `supabase()`) or to `orm()`. For each key, check in the contract source whether the model is a variant: its `model` block in `schema.prisma` has `@@base(Base, "value")`. Skip keys whose model has no `@@base`.

For each key that names a variant:

1. Remove the key from `collections`.
2. Find the code that calls the class's methods on the variant's collection, such as `db.orm.public.Bug.critical()`, and sort the methods by the fields they use.
3. A method that uses only the base model's fields (those of the model named in `@@base`) moves to a class for the base model, `class TaskCollection extends Collection<Contract, 'Task'>`, registered as `collections: { Task: TaskCollection }`. A class's methods are gone after `variant(value)`, so call the method before it, as for a class method `titled(...)` of your own: `db.orm.public.Task.titled('Crash').variant('bug')`.
4. A method that uses a field only the variant declares, such as `severity` on `Bug`, does not compile on the base model's class. Turn it into a fragment made from the variant's collection, and apply it with `with`:

   ```ts
   const critical = db.orm.public.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }));
   await db.orm.public.Bug.with(critical).all();
   ```

   A method that takes arguments becomes a function that returns a fragment: `const bySeverity = (severity: string) => db.orm.public.Bug.fragment((bugs) => bugs.where({ severity }))`.

Run the tests that cover these calls afterwards.
