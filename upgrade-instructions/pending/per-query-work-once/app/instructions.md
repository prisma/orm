---
changes:
  - id: mocked-aggregate-methods-of-a-collection
    summary: |
      A collection now inherits its aggregate methods, such as `count()` in an `include` callback, and has none of its own. A test that wraps one with `vi.spyOn(posts, 'count')` or `mock.method(posts, 'count')` can fail, and an aggregate method that is added to the prototype of a collection class after its first use is ignored.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "\\bspyOn\\(\\s*[^,;]+,\\s*['\"](?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)['\"]"
        - "\\bmock\\.method\\(\\s*[^,;]+,\\s*['\"](?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)['\"]"
        - "\\.prototype(?:\\.|\\[\\s*['\"])(?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)(?:['\"]\\s*\\])?\\s*=(?![=>])"
---

## `mocked-aggregate-methods-of-a-collection`

This applies only to code that mocks or patches an aggregate method of a collection, such as `count` in `include('posts', (posts) => posts.count())`. The methods are `count`, `countBigInt`, `sum`, `sumBigInt`, `avg`, `avgDecimal`, `min` and `max`, and those that an extension adds. Calls of these methods need no change. A match in code that has nothing to do with a Prisma collection needs none either.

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

  An assigned mock belongs to that one collection, and `vi.restoreAllMocks()` or `mock.restoreAll()` doesn't remove it. `Reflect.deleteProperty(posts, 'count')` gives the real method back.

- **An aggregate method that is added to the prototype of a collection class after the first collection of that class was made is ignored,** without an error, and the ORM's own method is used. Declare it in the class instead:

```ts
// Before
Posts.prototype.count = function () { … };
// After
class Posts extends Collection<Contract, 'Post'> {
  count() { … }
}
```

  A method that the class declares can be replaced or mocked on its prototype at any time, as before.
