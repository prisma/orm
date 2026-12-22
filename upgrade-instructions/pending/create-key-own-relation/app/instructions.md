---
changes:
  - id: create-key-needs-its-own-relation
    summary: |
      In the SQL ORM client, a relation callback in the data of `create()` stands in only for the required key of its own relation. A row that leaves out a required foreign key and has only the callback of another relation no longer compiles, and neither does a row that leaves out a required field other models point to, such as an `id` without a default. This is a bug fix that can stop a build: the rows used to compile, and the database refused them. It applies to every model, polymorphic or not, and replaces the rule of the entry `create-needs-foreign-key-or-callback`, which accepted any relation callback.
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

**Find the missing key.** The compiler prints one message for each form of `create()`. Read the list of missing fields under "Overload 1". Ignore each field whose own relation has a callback in the row, and supply the others. The messages after it can name a relation that the row does not need.

**Take the value from the surrounding code**, as `session.authorId` above. Do not write a literal such as `1` to make the call compile: the row would belong to the wrong record. If nothing in the code identifies the related row, stop and ask, because this call fails at run time today.

- On a variant, a base model's relation supplies the base model's key, and the variant's own relation supplies the variant's own key.
- A relation field given as `undefined`, such as `author: maybeCallback`, does not count as a callback. Where the callback is optional, write one `create()` with it and one with the key.
- In a test that expects the database to refuse the row, keep the row and put `// @ts-expect-error` with the reason above the line the compiler reports.
- Where the database has a default for the field that the contract does not declare, such as one added by hand, declare the default in the contract and emit it again.
- Where a database trigger fills the field, the types cannot know it, and the call works today. Give the value in the row if the code has it. Otherwise keep the call, and put `// @ts-expect-error` with a comment that names the trigger above the line the compiler reports.
- Where a `// @ts-expect-error` above a `create()` with a wrong value is now reported as unused, move it to the line of that value: for a model without a required foreign key, the compiler reports the error there.
