---
changes:
  - id: codec-parameters-are-a-copy
    summary: |
      The factory of a parameterized codec now gets a copy of the column's type parameters, so what it writes to them no longer reaches the contract or the codec references. A codec reference is now frozen, and code that writes to it throws. That includes a parameter schema (`paramsSchema`) that writes to its input.
  - id: mocked-aggregate-methods-of-a-collection
    summary: |
      A test can fail when it mocks an aggregate method of a collection, such as `count()` in an `include` callback, with `vi.spyOn(posts, 'count')` or `mock.method(posts, 'count')`. And when code writes a method with the name of an aggregate to a collection class after the class was first used, that method is now ignored.
---

## `codec-parameters-are-a-copy`

This applies only to an extension that writes to a codec reference, or that has a parameterized codec, such as a vector with its length, whose factory or parameter schema writes to the type parameters. The samples use this type for the parameters:

```ts
type VectorParams = { length: number; metric?: string };
```

- **A factory that fills in a default,** as in `params.metric ??= 'l2'`, still works, and the codec that it makes has the default. Before, the default could also end up in the application's contract, and so in the codec reference of the column. Code of yours that reads it there, for example in an operation or in what renders the column's type, now finds the parameters as the contract has them. Fill in the default there, too:

```ts
const params = ref.typeParams as VectorParams;
// Before: relied on the factory having written `metric`
const metric = params.metric;
// After
const metric = params.metric ?? 'l2';
```

- **A parameter schema that writes to its input makes an `include` throw.** Only the factory gets a copy. If the schema fills in a default in place, an `include` of a model with such a column fails with `Cannot add property metric, object is not extensible`. Return a new object from the schema:

```ts
// Before
validate: (input) => {
  const value = input as VectorParams;
  value.metric ??= 'l2';
  return { value };
},
// After
validate: (input) => {
  const value = input as VectorParams;
  return { value: { ...value, metric: value.metric ?? 'l2' } };
},
```

- **Writing to a codec reference throws a `TypeError`,** also for a codec without parameters. `codecRefForColumn()` now returns one frozen object for each column, which all queries share. Make a copy and change that:

```ts
const ref = codecDescriptors.codecRefForColumn('public', 'Doc', 'embedding');
if (ref === undefined) throw new Error('The contract has no such column.');
const params = ref.typeParams as VectorParams;
// Before
params.metric = 'l2';
// After
const changed = { ...ref, typeParams: { ...params, metric: 'l2' } };
```

## `mocked-aggregate-methods-of-a-collection`

This applies only to code that mocks or patches an aggregate method of a collection, such as `count` in `include('posts', (posts) => posts.count())`. The methods are `count`, `countBigInt`, `sum`, `sumBigInt`, `avg`, `avgDecimal`, `min` and `max`, and those that your extension adds. An extension meets it mostly in its tests. Calls of these methods need no change.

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
