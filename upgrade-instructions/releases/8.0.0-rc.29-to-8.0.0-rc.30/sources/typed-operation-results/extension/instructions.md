---
changes:
  - id: predicate-result-has-no-node-methods
    summary: |
      A predicate operation called on an ORM field, such as `p.title.ilike('%x%')`, returns a Boolean field instead of a syntax-tree node, so a node method such as `.not()` on it no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox|stDwithin|stContains|stWithin|stIntersects|stIntersectsBbox)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.(?:not|toExpr|accept|rewrite|fold|collectColumnRefs|collectParamRefs|baseColumnRef)\('
  - id: predicate-result-is-not-a-node
    summary: |
      A predicate operation called on an ORM field no longer returns a syntax-tree node; an annotation as `AnyExpression` no longer compiles, and a cast to a node class such as `OperationExpr` or an `instanceof` check must take the node from `buildAst()` first.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox|stDwithin|stContains|stWithin|stIntersects|stIntersectsBbox)\()[\s\S]*\b(?:AnyExpression|OperationExpr)\b'
  - id: value-result-comparison-is-a-condition
    summary: |
      A comparison on the result of a value operation, such as `p.title.fullTextRank(q).gt(0.1)`, returns a Boolean field instead of a syntax-tree node, so a node method such as `.not()`, a read of a node member, or an annotation as `AnyExpression` no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.(?:fullTextRank|fullTextHeadline|cosineDistance|cosineSimilarity|distance|distanceSphere|stDistance|stDistanceSphere)\((?:[^()]|\([^()]*\))*\)\s*\.(?:eq|neq|gt|gte|lt|lte|like|in|notIn|isNull|isNotNull)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|kind\b|left\b|right\b|op\b|accept\(|rewrite\()'
  - id: and-or-not-with-operation-results
    summary: |
      `and`, `or` and `not` from the `orm-client` path, called with a predicate result or a comparison on a value result and no operand that is a node, no longer return a node. They return an expression, or for a spread a node or an expression, so a node method or member on the result no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:and|or|not)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|exprs\b|kind\b|expr\b)'
  - id: inferred-condition-type
    summary: |
      A variable or array whose type TypeScript inferred from one condition refuses a later condition of another type: a node after a predicate result or a comparison on a value result, or an expression without methods after a field comparison or a condition from `fns`.
  - id: fns-and-or-typed-by-predicate-results
    summary: |
      `fns.and` and `fns.or` count a predicate result or a comparison on a value result among their operands with its own nullability, so their result may be typed not nullable.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bfns\.(?:and|or)\('
  - id: exact-condition-type-in-type-tests
    summary: |
      A type test that asserts the exact type of a condition, such as `expectTypeOf(p.views.gt(1)).toEqualTypeOf<Expression<...>>()`, fails, because a condition is now a Boolean field.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'toEqualTypeOf<\s*(?:Expression|FunctionCondition|AnyExpression)\b'
---

# Conditions and operation results are fields

This concerns extension code that calls an operation or a comparison on a field of the ORM's model accessor, or a function of `fns`, in a callback such as `where` or `orderBy`. The body of a collection method the extension contributes is such code. The operations an extension declares, and how it declares them, do not change.

## Terms

In the examples:

- `collection` is an ORM collection, such as the one a collection method works on, and `Post` with the fields `id`, `title`, `views`, `embedding` and the relation `comments` is an application's model.
- `p` is the model accessor a `where` callback receives, as in `collection.where((p) => p.views.gt(100))`.
- `fns` is the member of the callback's second argument, as in `where((p, { fns }) => fns.eq(p.id, 1))`.
- `CodecField`, `Condition`, `and`, `or`, `not` and `all` come from `@prisma/orm-family-sql/orm-client`, called the `orm-client` path below.
- `Contract` is the type of an emitted `contract.d.ts`. In code generic over the contract, leave a result unannotated where these instructions annotate it with `Contract`, and keep each condition that has another type in its own variable.

Terms:

- A syntax-tree node, or node, is a value of the type `AnyExpression`, such as `OperationExpr` or `AndExpr`. Relation filters such as `p.comments.some()`, and `all()`, the condition every row meets, as in `where(all())`, return nodes.
- An expression is a value with `returnType` and `buildAst()`, which returns its node. An expression without methods is one that has nothing else.
- A predicate operation is one whose declared result is boolean: `ilike`, `fullTextMatches` (Postgres); `stDwithin`, `stContains`, `stWithin`, `stIntersects`, `stIntersectsBbox` (PostGIS, without the `st` prefix in the last release). Its result when it is called as a method on a field, as in `p.title.ilike('%x%')`, is a predicate result: the field of the codec the operation declares, `pg/bool@1` for each of these, which is the Boolean field on Postgres.
- A value operation is any other: `fullTextRank`, `fullTextHeadline` (Postgres); `cosineDistance`, `cosineSimilarity` (pgvector); `stDistance`, `stDistanceSphere` (PostGIS, `distance` and `distanceSphere` in the last release). Its result when it is called as a method on a field is a value result.
- An operation another extension registers, your own among them, follows the same rules. The detection patterns name only the operations above: search for calls of other operations on fields too, in your code and your tests.
- `CodecField<Contract, CodecId, N>` is the type a model field of the codec `CodecId` has, nullable when `N` is `true`. Which comparison methods it has depends on the traits the codec declares, such as `equality` and `order`.
- A condition is what `where` accepts: a node, or an expression of the contract's boolean codec.
- A Boolean field is the `CodecField` of the contract's boolean codec: `CodecField<Contract, 'pg/bool@1', false>` on Postgres, `true` as the third argument when it is nullable. The boolean codec is `mysql/boolean@1` on MySQL and MariaDB and `sqlite/boolean@1` on SQLite. Where an example writes `pg/bool@1` for a predicate result of another operation, write the codec that operation declares.

## What changed

What an ORM callback builds from a field is now a field of the codec of what it built, and a condition built from a field or from `fns` is a Boolean field; relation filters and `all()` are still nodes. A Boolean field is an expression, so `where`, the relation filters, `and`, `or`, `not`, `fns.and` and `fns.or` accept it where they accepted a condition before, and the SQL does not change.

| Written as | In the last release | Now |
| --- | --- | --- |
| a predicate operation on a field, `p.title.ilike('%x%')` | a node | a Boolean field |
| a value operation on a field, `p.title.fullTextRank(q)` | an object with `asc()`, `desc()` and comparison methods that return nodes | the field of the operation's return codec, `CodecField<Contract, 'pg/float4@1', false>` for `fullTextRank`, when the contract has that codec |
| a comparison on a field, `p.views.gt(10)`, `p.title.isNull()` | an expression without methods | a Boolean field |
| a comparison on a value result, `p.title.fullTextRank(q).gt(0.1)` | a node | a Boolean field |
| `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists`, `and`, `or`, and an operation called through `fns` whose result is boolean, such as `fns.ilike(p.title, '%x%')` | an expression without methods | a Boolean field |
| `fns.raw` with `.returns('pg/bool@1')` | an expression with `asc()` and `desc()` | a Boolean field that also has `asc()` and `desc()` |
| a relation filter, `p.comments.some()` | a node | a node |

An operation result is nullable when the field can be null, or when the operation's signature says so for the arguments given: an operation that is null for a null operand is nullable when an argument can be null: `p.embedding.cosineDistance(v)` on a nullable `embedding` is `CodecField<Contract, 'pg/float8@1', true>`, and so is `p.title.ilike(p.subtitle)`, as a condition, with a nullable `subtitle`. On a field that cannot be null the method has two signatures, so call it to get the exact type: `ReturnType<typeof p.title.ilike>` reads the last one, which is nullable. A comparison on a value result is nullable when the result or the argument is. The nullability of the other entries in the table is what it was, except that of `fns.and` and `fns.or` (`fns-and-or-typed-by-predicate-results`).

An operation result and a condition now have what a field of their codec has:

- The comparison methods the codec's traits give. A condition on Postgres has `eq`, `neq`, `in`, `notIn`, `isNull` and `isNotNull`, so `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` compile and are sent as written, as in `WHERE ("posts"."views" > $1) IS NULL`. `pg/bool@1` has no `order` trait, so a condition has no `asc()` or `desc()`, except a result of `fns.raw`.
- The operations registered for the codec, as in `p.title.fullTextHeadline(q).ilike('%<b>%')`.
- On a nullable result, comparison methods that accept `null`, as a nullable field's do: `p.embedding.cosineDistance(v).eq(null)`.

An annotation of a field comparison or a condition from `fns` as `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` or `Condition<Contract>` keeps compiling. What stops compiling, or fails at run time:

- a node method, a node member or a node type on a value that was a node: a predicate result, a comparison on a value result, and the result of `and`, `or` and `not` when one of these is an operand and no operand is a node (the first four entries below);
- an `instanceof` check or a cast through `unknown` on such a value, which TypeScript does not report: at run time the check is `false` and a node member read through the cast is `undefined` (the same entries say where);
- a field method chosen by a variable that names several operations with different parameters, such as `p.path[name](value)`, on a field that cannot be null: TypeScript cannot call a union of methods with two signatures each. Call each method by its name;
- a variable or array whose type TypeScript inferred (`inferred-condition-type`);
- `nullable: true` on some results of `fns.and` and `fns.or` (`fns-and-or-typed-by-predicate-results`);
- an exact type assertion on a condition (`exact-condition-type-in-type-tests`).

The types of `and`, `or` and `not` from the `orm-client` path do not change. When each operand is written as its own argument and is an expression, they return an expression without methods, so `not(p.views.gt(10)).isNull()` and `and(a, b).eq(false)`, where `a` and `b` are conditions, do not compile, as in the last release. Use `fns.and` and `fns.or` in place of `and` and `or` where the result needs methods: `fns.and(a, b).eq(false)`. `fns` has no `not`.

`Condition<Contract>` may be a node, so a value of that type has no `buildAst()` and no methods. Annotate a value `Condition<Contract>` only where the code passes it on to `where`, a relation filter, `and`, `or`, `not`, `fns.and` or `fns.or`.

## `predicate-result-has-no-node-methods`

Replace `.not()` on a predicate result with `not` from the `orm-client` path; `fns` has no `not`:

```ts
import { not } from '@prisma/orm-family-sql/orm-client';

// before: collection.where((p) => p.title.ilike('%x%').not());
collection.where((p) => not(p.title.ilike('%x%')));
```

Call any other node method, such as `collectColumnRefs()` or `toExpr()`, on the node: `p.title.ilike('%x%').buildAst().collectColumnRefs()`.

## `predicate-result-is-not-a-node`

- An `instanceof` check on the result is now `false` at run time, and TypeScript does not report it. Check the node instead.

  ```ts
  // before: result instanceof OperationExpr
  result.buildAst() instanceof OperationExpr
  ```

- A cast to a node class, such as `OperationExpr` from `@prisma/orm-family-sql/relational-core/ast`, no longer compiles. A cast through `unknown` compiles, and a node member read on it is `undefined` at run time. Cast the node instead.

  ```ts
  // before: const op = p.title.ilike('%x%') as OperationExpr;
  const op = p.title.ilike('%x%').buildAst() as OperationExpr;
  ```

- A variable annotated `AnyExpression` that holds a predicate result: remove the annotation, or annotate it `Condition<Contract>` where the code only passes it on.

  ```ts
  import type { Condition } from '@prisma/orm-family-sql/orm-client';

  // before: const matches: AnyExpression = p.title.ilike('%x%');
  const matches: Condition<Contract> = p.title.ilike('%x%');
  ```

- A function whose parameter is typed `AnyExpression` and that receives a predicate result: pass the node, as in `walk(p.title.ilike('%x%').buildAst())`. Or type the parameter `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, a type that takes both nullabilities, with `Expression` from `@prisma/orm-family-sql/builder/types`, and call `buildAst()` on it where the body needs the node.

Notes on the detection:

- A file may match just because it names `AnyExpression` and calls something unrelated, such as `element.contains(other)`; change only results of operations called on ORM fields. A file also still matches after it is rewritten, because the rewrites keep `OperationExpr` or `AnyExpression`, as in `p.title.ilike('%x%').buildAst() as OperationExpr`; such a match needs no further change.
- The detection does not find a cast to, or an `instanceof` check against, a node class other than `OperationExpr`. In the files that call a predicate operation, search for `instanceof` and `as` followed by a name ending in `Expr`, such as `BinaryExpr`.

Remove an import that is no longer used.

## `value-result-comparison-is-a-condition`

A comparison on a value result is a Boolean field, nullable when the result or the argument is. Rewrite it as for a predicate result above:

- Replace `.not()` with `not(...)`: `not(p.title.fullTextRank(q).gt(0.1))`.
- Where code reads the node, such as `.kind`, `.left`, `.right`, `.op`, `.accept(...)` or `.rewrite(...)`, or passes the comparison where a node is expected, call `.buildAst()` on it first.
- Replace an annotation as `AnyExpression` with `Condition<Contract>` where the code only passes the value on, or leave the type to inference.
- A cast through `unknown` to a node class, such as `(rank.lt(1) as unknown as BinaryExpr).left` with `const rank = p.title.fullTextRank(q)`, compiles and reads `undefined` at run time; cast the node instead, as in `(rank.lt(1).buildAst() as BinaryExpr).left`.

Notes on the detection:

- It finds a node method or member read directly on such a comparison.
- It does not find an annotation as `AnyExpression`, a comparison passed to a parameter typed as a node, a cast or an `instanceof` check. In the files that call a value operation, search for `AnyExpression`, `instanceof`, and `as` followed by a name ending in `Expr`.

## `and-or-not-with-operation-results`

What `and`, `or` and `not` from the `orm-client` path return depends on the types of their operands where they are called:

| Operands | Result |
| --- | --- |
| an operand typed as a node, such as `p.comments.some()` | a node: `AndExpr`, `OrExpr`, or `AnyExpression` for `not` |
| each operand written as its own argument and typed as an expression | an expression without methods |
| a spread of an array, as in `and(...conds)`, or operands typed `Condition<Contract>`, with no operand typed as a node | a node or an expression: TypeScript cannot tell which from these types |

A predicate result and a comparison on a value result were nodes and are now expressions. A call in which every operand that was a node is one of them now gives the second or the third row, where it gave the first:

```ts
// before: and(p.title.ilike('%a%'), p.views.gt(1)).not()
not(and(p.title.ilike('%a%'), p.views.gt(1)));

// before: const both: AndExpr = and(p.title.ilike('%a%'), p.views.gt(1));
const both = and(p.title.ilike('%a%'), p.views.gt(1));
const node = both.buildAst();

// before: and(...conds).not(), with const conds = [p.title.ilike('%a%'), p.title.ilike('%b%')]
not(and(...conds));
```

- Replace `.not()` on the result with `not(...)` around it.
- For the second row, where code reads the node, such as `.exprs`, `.kind` or `.expr`, call `.buildAst()` on the result first. Where code annotates the result as `AndExpr`, `OrExpr` or `AnyExpression`, leave the type to inference. For the third row neither a node member nor `.buildAst()` compiles. Pass the operands as separate arguments, so the second row applies, and call `.buildAst()`; or, inside a callback, use `fns.and(...conds)` or `fns.or(...conds)`, which take a spread and return a Boolean field, which has `.buildAst()`. Otherwise a node member cannot be read from the result; replace a `.not()` on it with `not(...)` around the call.
- An `instanceof AndExpr`, `OrExpr` or other node class check on the result is `false` at run time when the call has at least one operand and every operand is an expression when it runs, as in the second row, or a spread of an array that is not empty and holds only expressions; there, check `.buildAst()` instead. With no operand, as for an empty array, or with an operand that is a node, such as a relation filter, the result is still a node and the check does not change.

The detection finds a node method or member read directly on a call of `and`, `or` or `not`, also when an operand is a node and nothing changed; change only calls with a predicate result or a comparison on a value result among the operands. It does not find an annotation such as `const both: AndExpr`, or an `instanceof` check: in files that call `and`, `or` or `not`, search for `AndExpr`, `OrExpr`, `AnyExpression` and `instanceof`.

## `inferred-condition-type`

This change has no detection pattern; the TypeScript compiler reports each place. A variable or array whose type TypeScript inferred from its first condition refuses a later condition of another type:

| Type inferred from | Now refuses |
| --- | --- |
| a predicate result, or a comparison on a value result | a node, such as a relation filter or `all()` |
| a field comparison, or a condition from `fns` | an expression without methods, such as the result of `and`, `or` or `not` from the `orm-client` path |
| any condition | a condition of the other nullability, which the last release refused too |

Annotate the variable `Condition<Contract>` or the array `Condition<Contract>[]`:

```ts
// before: const conds = [p.title.ilike('%a%')];
const conds: Condition<Contract>[] = [p.title.ilike('%a%')];
conds.push(p.comments.some(), all());

// before: let c = fns.eq(p.id, 1);
let c: Condition<Contract> = fns.eq(p.id, 1);
c = not(p.views.gt(1));
```

These keep compiling without an annotation, because TypeScript infers the type from every condition:

- a list written in one array literal, such as `[p.title.ilike('%a%'), p.comments.some()]`;
- a ternary, such as `flag ? p.views.gt(1) : and(p.views.gt(1), p.views.lt(5))`;
- an array that starts empty, `const conds = []`, and is filled with `push` before it is used.

## `fns-and-or-typed-by-predicate-results`

In the last release, `fns.and` and `fns.or` counted an operand that was a node as nullable. A predicate result and a comparison on a value result were nodes; now each counts with its own nullability, as a field comparison does. So on fields that are not nullable, the result may now be typed not nullable:

```ts
// before: const both: Expression<{ codecId: 'pg/bool@1'; nullable: true }> = fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q));
const both = fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q));
// CodecField<Contract, 'pg/bool@1', false>
```

The same holds when such an operand is a call of `and`, `or` or `not` with its operands written as separate arguments, one of them a predicate result or a comparison on a value result. A call with a spread, `and(...conds)`, still counts as nullable.

- Where code annotates or asserts the result with `nullable: true`, change it to the nullability the operands give: `true` when an operand is nullable, where an operand that is a node, such as a relation filter, counts as nullable; otherwise `false`. Or leave the type to inference.
- The detection finds every call of `fns.and` and `fns.or`. Change only those with such an operand and an annotation or assertion of the result.

## `exact-condition-type-in-type-tests`

A type test that asserts the exact type of a field comparison, a comparison on a value result, a predicate result or a condition from `fns`, with `Expression`, `FunctionCondition` (the type of a built-in condition from `fns` in the last release) or `AnyExpression`, fails. Assert the Boolean field instead:

```ts
import type { CodecField } from '@prisma/orm-family-sql/orm-client';

// before: expectTypeOf(p.views.gt(1)).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: false }>>();
expectTypeOf(p.views.gt(1)).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
// before: expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<AnyExpression>();
expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
```

The detection also finds assertions of other values; change only those whose subject is one of the conditions above.
