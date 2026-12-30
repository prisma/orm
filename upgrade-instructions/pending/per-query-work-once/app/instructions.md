---
changes:
  - id: mocked-aggregate-methods-of-a-collection
    summary: |
      A test can fail when it mocks an aggregate method of a collection, such as `count()` in an `include` callback, with `vi.spyOn(posts, 'count')` or `mock.method(posts, 'count')`. And when code writes a method with the name of an aggregate to a collection class after the class was first used, that method is now ignored.
---

## `mocked-aggregate-methods-of-a-collection`

This applies only to code that mocks or patches an aggregate method of a collection, such as `count` in `include('posts', (posts) => posts.count())`. The methods are `count`, `countBigInt`, `sum`, `sumBigInt`, `avg`, `avgDecimal`, `min` and `max`, and those that an extension adds. Calls of these methods need no change.

Look through the mocks in your tests, such as `spyOn` and `mock.method`, and through code that writes to a class's prototype. A mock is affected when it is made on a Prisma collection and names one of these methods. A write to a prototype is affected when the class extends `Collection` and the name is one of these methods.

- **`vi.spyOn(posts, 'count')` of Vitest throws when the real method is called through it.** It still works with a replacement, such as `vi.spyOn(posts, 'count').mockReturnValue(…)`. To call the real method, assign a mock that wraps it. `Object.assign` does it without a type error, because the types mark the method as `readonly`:

```ts
// Before
const count = vi.spyOn(posts, 'count');
// After
const count = vi.fn(posts.count);
Object.assign(posts, { count });
```

- **`mock.method(posts, 'count')` of `node:test` throws,** also with a replacement. Assign a mock here, too:

```ts
// Before
const count = mock.method(posts, 'count');
// After
const count = mock.fn(posts.count);
Object.assign(posts, { count });
```

  For a replacement, assign `mock.fn(() => …)`.

  Another test tool, such as Sinon, may fail in a similar way. Assign its mock there, too.

  An assigned mock belongs to that one collection, and `vi.restoreAllMocks()` or `mock.restoreAll()` doesn't remove it. `Reflect.deleteProperty(posts, 'count')` gives the real method back.

- **A method that your code adds to a collection class too late is ignored.** This is about code such as `Posts.prototype.count = …`, where the method has the name of an aggregate. If it runs after the client has used the class for the first time, Prisma's own `count()` runs instead, without an error. Add the method earlier, for example right after the class:

```ts
class Posts extends Collection<Contract, 'Post'> {}
Object.assign(Posts.prototype, { count: () => 1 });
```

  Once the class has the method, you can still replace or mock it on `Posts.prototype` at any time, as before.
