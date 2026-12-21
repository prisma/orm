---
changes:
  - id: undefined-in-filter-objects
    summary: |
      In the SQL ORM client, a filter object may not have a field whose value is `undefined`; such a field used to be left out. It is a compile error where the type shows it, and throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-filter-value'`) or, for `cursor()`, `ORM.CURSOR_VALUE_MISSING` when the call runs. An optional filter is written with `.with((q) => value !== undefined && q.where({ field: value }))`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:where|first|firstOrThrow|whereUnique|cursor|orderBy|connect|disconnect|some|every|none|count)\s*(?:\?\.)?\('
        - '\[[''"](?:where|first|firstOrThrow|whereUnique|cursor|orderBy|connect|disconnect|some|every|none|count)[''"]\]'
        - '\[\s*[A-Za-z_$][\w$.]*\s*\]\s*(?:\?\.)?\('
  - id: with-result-must-be-an-object
    summary: |
      In the SQL ORM client, the function given to `with()` must return an object, such as a collection or a promise, or `undefined`, `null`, `false` or `''`, which leave the collection unchanged. Other results are a compile error and throw `ORM.ARGUMENT_INVALID`. A function that returns `any` gives the collection's type, where it gave `any`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.with\s*(?:\?\.)?\('
        - '\[[''"]with[''"]\]'
  - id: every-row-member
    summary: |
      Every collection of the SQL ORM client has a method named `everyRow`, so a custom collection class can no longer declare a member of that name with another signature, and an aggregate operation can no longer have the name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\beveryRow\b'
  - id: collection-state-every-row
    summary: |
      `CollectionState` of the SQL ORM client has a required property `everyRow`, which is `true` when `everyRow()` marked the collection.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionState\b'
        - '\bvariantFilter\b'
  - id: write-constraint-name
    summary: |
      The bulk writes of a SQL ORM collection name their requirement `CallWhereOrEveryRowFirst` in compile errors, where they named `HasWhere`. A filtered collection, or one marked with `everyRow()`, satisfies both, so `Filtered<C>` no longer proves that a filter exists.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bHasWhere\b'
        - '\bFiltered<'
---

## `undefined-in-filter-objects`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the calls of the SQL ORM client. `detection` also matches calls of the MongoDB ORM and the query builders, which are unchanged.

**Compile first.** The compiler reports each field whose value may be `undefined` in `where`, `first`, `firstOrThrow`, their `prepared` forms, `cursor`, the relation filters (`some`, `every`, `none`, `count`) and the `where` of a nested write. For each, decide what was meant, and do not choose `with` because it compiles:

- **The value is required.** Check it before the query and stop when it is missing. In `where({ tenantId, id }).deleteAll()` with an `id` that may be `undefined`, leaving the filter out deletes everything the tenant has.
- **The filter is optional.** Put the condition inside `with`, which leaves the collection unchanged when its function returns `undefined`, `null`, `false` or `''`:

  ```ts
  // Before
  db.orm.public.Article.where({ tenantId, status, stock });

  // After
  db.orm.public.Article.where({ tenantId })
    .with((q) => status !== undefined && q.where({ status }))
    .with((q) => stock !== undefined && q.where({ stock }));
  ```

  `with` applies or skips a whole condition. For a relation filter, put the whole `where` that holds it inside `with`. A nested write's `where` has no `with`: choose in JavaScript. `status !== undefined ? posts.where({ status }).deleteAll() : posts.deleteAll()` keeps what the old code did, which is to write every related row when there is no value; `: []` in its place writes none. A nested `updateFirst` or `deleteFirst` on a to-many relation needs a filter, so only `: []` compiles there.
- **Rows that have no value are meant.** Pass `null`.

**Then look for the cases the compiler does not see.** They fail when the call runs. Follow each filter that is not written as an object literal back to where it is built:

- an object whose type has optional properties, such as `where(input)` with `input: { status?: string }`;
- a variable annotated as `ShorthandWhereFilter<…>`, and `flag ? filter : {}`;
- plain JavaScript, and values typed `any`.
- a call through a computed method name, such as `rows[method]({ status })`.

Build such a filter without the missing keys, or write each condition with `with`.

**Arguments that are `undefined`.** `first(filter)` and `firstOrThrow(filter)` with a `filter` that is `undefined` used to read the first row and are refused; `first()` and `first(undefined, configure)` still read it. In TypeScript, `first(filter, configure)` with a `filter` that may be `undefined` does not compile: check the filter first, or pass `undefined` itself when every row is meant. `some(undefined)`, `none(undefined)` and `count(undefined)` used to mean any related row, and `disconnect(undefined)` used to unlink every related row; they are refused. Leave the argument out where that was meant.

**`whereUnique`** used to leave out an `undefined` field next to a complete key, and refuses it now. Remove the field.

**`cursor`** used to return the first page when every field was `undefined`. Write `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))` for the page that has no cursor. `cursor({})` still changes nothing.

Other code that stops compiling:

- A relation filter's object takes the related model's fields, so a misspelled field or a value of the wrong type is an error. It failed when the call ran. `cursor` takes the model's value types in the same way, so a value typed `unknown` needs a type.
- `collection.prepared[method]()` with a method name that may be `all` or `first`: call each method by its name.
- `Parameters<…['first']>[0]` and `Parameters<…['firstOrThrow']>[0]` are no longer the filter type: write `ShorthandWhereFilter<Contract, Namespace, Model>` for an object filter.
- A list passed where one filter object goes, such as `where([{ … }, { … }])` for Prisma 7's `OR`, is an error. Use `or(…)` in a callback.
- Nested-write mutators (the argument of a relation's callback in `create` and `updateFirst`) with different type arguments are not assignable to each other. Type a helper's parameter with the mutator's own type arguments.

A promise, a `Map`, a `Set` or a `Date` passed as a filter used to add no condition, and is refused when the call runs. Await a filter that an async function builds.

The MongoDB ORM is unchanged: it still leaves out a field whose value is `undefined`.

## `with-result-must-be-an-object`

In each `with()` call the compiler reports:

- **The function may return `0`, or `false` next to `undefined` or `null`.** Write the test as `value !== undefined && …`, or `value === true && …` for an optional flag.
- **The function returns nothing.** Add the `return`.
- **The function returns `unknown`, or a value that is not an object**, such as a string. Call the function directly: `read(posts)` in place of `posts.with(read)`.
- **The function returns `any`.** `with` used to give `any` and now gives the collection's own type. Where the result was used as something else, as in `const rows: number[] = posts.with((q) => read(q))`, call the function directly or give it a return type.
- **A generic wrapper around `with`**, such as `<R>(fn: (posts: PostCollection) => R) => posts.with(fn)`: write `<R extends object>`.

A conditional that ends in the collection itself, `with((posts) => (search ? posts.where(…) : posts))`, stays correct.

## `every-row-member`

Rename a member called `everyRow` of a custom collection class, and an aggregate operation of that name, which `orm()` refuses. To change every row of a table on purpose, call `everyRow()` before the write: `db.orm.public.Session.everyRow().deleteAll()`. Code that got past the compile error another way, such as `where({}).deleteAll()`, changes every row today, and will be refused when it runs before Prisma 8.0 is released. Write `everyRow()` in its place.

## `write-constraint-name`

A function that takes `Filtered<C>` or `C extends HasWhere` still compiles, and now also accepts a collection marked with `everyRow()`. If the function relies on there being a filter, say so in its documentation, or add the filter itself. A test that asserts the printed compile error of `updateAll`, `updateAndCount`, `updateFirst`, `deleteAll`, `deleteAndCount` or `deleteFirst` must expect `CallWhereOrEveryRowFirst` in place of `HasWhere`.

## `collection-state-every-row`

Code that builds a `CollectionState` object property by property must add `everyRow: false`. A state copied from a collection's `state` has it.
