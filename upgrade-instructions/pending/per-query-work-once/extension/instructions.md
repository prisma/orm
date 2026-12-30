---
changes:
  - id: codec-parameters-are-a-copy
    summary: |
      The factory of a parameterized codec now gets a copy of the column's type parameters, so what it writes to them no longer reaches the contract or the codec references. A codec reference is now frozen, and code that writes to it throws. That includes a parameter schema (`paramsSchema`) that writes to its input.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "\\b(?:params|typeParams)(?:\\.\\w+|\\[[^\\]]+\\])+\\s*(?:\\?\\?|\\|\\|)?=(?![=>])"
        - "\\bparamsSchema\\b"
        - "\\bcodecRefForColumn\\("
        - "\\bObject\\.assign\\(\\s*(?:\\w+\\.)*(?:params|typeParams)\\s*,"
  - id: mocked-aggregate-methods-of-a-collection
    summary: |
      A collection now inherits its aggregate methods, such as `count()` in an `include` callback, and has none of its own. A test that wraps one with `vi.spyOn(posts, 'count')` or `mock.method(posts, 'count')` can fail, and an aggregate method that is added to the prototype of a collection class after its first use is ignored.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - "\\bspyOn\\(\\s*[^,;]+,\\s*['\"](?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)['\"]"
        - "\\bmock\\.method\\(\\s*[^,;]+,\\s*['\"](?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)['\"]"
        - "\\.prototype(?:\\.|\\[\\s*['\"])(?:count(?:BigInt)?|sum(?:BigInt)?|avg(?:Decimal)?|min|max)(?:['\"]\\s*\\])?\\s*=(?![=>])"
        - "\\bSqlAggregateDescriptor\\b"
        - "\\baggregateDescriptors\\b"
---

## `codec-parameters-are-a-copy`

This applies only to an extension with a parameterized codec, such as a vector with its length, and only if its code writes to the type parameters or to a codec reference.

- **A factory that fills in a default,** as in `params.metric ??= 'l2'`, still works, and the codec that it makes has the default. Before, the default could also end up in the application's contract, and so in the codec reference of the column. Code of yours that read it there, for example in an operation or in what renders the column's type, now finds the parameters as the contract has them. Fill in the default there, too:

```ts
// Before: relied on the factory having written `metric`
const { metric } = codecRef.typeParams;
// After
const { metric = 'l2' } = codecRef.typeParams;
```

- **A parameter schema that writes to its input makes an `include` throw.** Only the factory gets a copy. If the schema fills in a default in place, an `include` of a model with such a column fails with `Cannot add property metric, object is not extensible`. Return a new object from the schema:

```ts
// Before
validate: (value) => {
  value.metric ??= 'l2';
  return { value };
},
// After
validate: (value) => ({ value: { metric: 'l2', ...value } }),
```

- **Writing to a codec reference throws a `TypeError`.** `codecRefForColumn()` now returns one frozen object for each column, which all queries share. Make a copy and change that:

```ts
// Before
const ref = codecDescriptors.codecRefForColumn('public', 'Doc', 'embedding');
ref.typeParams.metric = 'l2';
// After
const { typeParams, ...rest } = codecDescriptors.codecRefForColumn('public', 'Doc', 'embedding');
const ref = { ...rest, typeParams: { ...typeParams, metric: 'l2' } };
```

## `mocked-aggregate-methods-of-a-collection`

This applies only to code that mocks or patches an aggregate method of a collection, such as `count` in `include('posts', (posts) => posts.count())`. The methods are `count`, `countBigInt`, `sum`, `sumBigInt`, `avg`, `avgDecimal`, `min` and `max`, and those that your extension adds. An extension meets it mostly in its tests, also with the aggregate methods that it adds itself: the patterns above name only Prisma's own. The last two patterns find an extension that adds one. Search your tests for its name, too. Calls of these methods need no change. A match in code that has nothing to do with a Prisma collection needs none either.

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
