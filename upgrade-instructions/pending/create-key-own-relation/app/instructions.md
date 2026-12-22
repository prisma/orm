---
changes:
  - id: create-key-needs-its-own-relation
    summary: |
      In the SQL ORM client, a row in `create()` that leaves out a required foreign key no longer compiles unless it has the callback of that key's own relation. A row that leaves out a required field other models point to, such as an `id` without a default, no longer compiles either. The database refused these rows, unless a trigger or a default the contract does not declare filled the key. It applies to every model, polymorphic or not, and replaces the rule of the entry `create-needs-foreign-key-or-callback`, which accepted any relation callback.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.create\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]create[''"]\]'
---

## `create-key-needs-its-own-relation`

This entry replaces `create-needs-foreign-key-or-callback`. If your upgrade includes both, follow only this one.

Change only the calls to `create()` of the SQL ORM client that the compiler reports. Each required key needs its field, or the callback of the relation that uses the field as its foreign key. In this example `Post.authorId` is required, and `Author.id` has no default:

```ts
// Before: compiled, and the database refused the row
await db.orm.public.Post.create({ title: input.title });
await db.orm.public.Post.create({
  title: input.title,
  comments: (comments) => comments.create([{ body: input.comment }]),
});
await db.orm.public.Author.create({
  name: input.name,
  posts: (posts) => posts.create([{ title: input.title }]),
});

// After
await db.orm.public.Post.create({ title: input.title, authorId: session.authorId });
await db.orm.public.Post.create({
  title: input.title,
  author: (author) => author.connect({ id: session.authorId }),
  comments: (comments) => comments.create([{ body: input.comment }]),
});
await db.orm.public.Author.create({
  id: input.authorId,
  name: input.name,
  posts: (posts) => posts.create([{ title: input.title }]),
});
```

**Find the missing key.** Read the last message the compiler prints for the call. It names the keys that nothing in the row supplies, or a relation that would supply one. TypeScript 5.9 prints another message before it, whose list also has keys that a callback supplies: ignore that one. If the list ends in "and N more", read the other keys from the model in the contract, and for a variant also from its base model. Compile again after the fix, because a message can name only the first missing key.

**Take the value from the surrounding code**, as `session.authorId` above. Do not write a literal such as `1` to make the call compile: the row would belong to the wrong record. For a missing `id`, use the value the application already assigns to that model; do not invent one. If nothing in the code gives the value, leave the call as it is, finish the others, and then ask, because the call fails at run time today unless the database fills the key.

- A relation field given as `undefined`, such as `author: maybeCallback`, does not count as a callback. Where the callback is optional, write one `create()` with it and one with the key.
- In a test that expects the database to refuse the row, keep the row and put `// @ts-expect-error` with the reason above the line the compiler reports.
- Where the database has a default for the field that the contract does not declare, such as one added by hand, declare the default in the contract and emit it again.
- Where a database trigger fills the field, the types cannot know it, and the call works today. Give the value in the row if the code has it. Otherwise keep the call, and put `// @ts-expect-error` with a comment that names the trigger above the line the compiler reports.
- Where a `// @ts-expect-error` above a `create()` is now reported as unused, move it to the line of the wrong value.
- Where a function is generic over the row, as in `<T extends Parameters<typeof db.orm.public.Post.create>[0]>(row: T)`, its `create(row)` no longer compiles, and the message names no key. Remove the type parameter and write `(row: Parameters<typeof db.orm.public.Post.create>[0])`. For a model whose keys can be given in more than 1,024 ways, such as eleven keys with one relation each, `create()` refuses that type too: write a type that lists the keys the function takes.
- Where a call gives `create` a type argument, as in `create<…>(…)`, remove it. The type arguments changed, and they are inferred.
