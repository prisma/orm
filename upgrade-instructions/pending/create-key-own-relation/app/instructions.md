---
changes:
  - id: create-key-needs-its-own-relation
    summary: |
      In the SQL ORM client, a relation callback in the data of `create()` stands in only for the required foreign key of its own relation. A row that leaves out a required foreign key and has only the callback of another relation no longer compiles, and neither does a row that leaves out a required field other models point to, such as an `id` without a default. It used to compile, and the database refused the row. This applies to every model, polymorphic or not.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.create\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]create[''"]\]'
---

## `create-key-needs-its-own-relation`

Where the compiler reports a missing key field in a `create()` of the SQL ORM client, give the field, or the callback of the relation that uses it as its foreign key. In this example `Post.authorId` is required, and `Author.id` has no default:

```ts
// Before: compiled, and the database refused the row
await db.orm.public.Post.create({
  title: 'Hello',
  comments: (comments) => comments.create([{ body: 'Hi' }]),
});
await db.orm.public.Author.create({
  name: 'Ada',
  posts: (posts) => posts.create([{ title: 'Hello' }]),
});

// After
await db.orm.public.Post.create({
  title: 'Hello',
  author: (author) => author.connect({ id: 1 }),
  comments: (comments) => comments.create([{ body: 'Hi' }]),
});
await db.orm.public.Author.create({
  id: 1,
  name: 'Ada',
  posts: (posts) => posts.create([{ title: 'Hello' }]),
});
```

- A row with several required foreign keys needs each one, or the callback of its relation.
- When the database has a default for the field that the contract does not declare, such as one added by hand, declare the default in the contract and emit it again.
- When a `// @ts-expect-error` above a `create()` with a wrong value is reported as unused, move it to the line of that value: for a model without a required foreign key, the compiler now reports the error there.
