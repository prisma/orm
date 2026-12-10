---
changes:
  - id: predicate-result-has-no-node-methods
    summary: |
      A predicate operation called on an ORM field, such as `p.title.ilike('%x%')`, returns an expression whose only method is `buildAst()`, so a syntax-tree node method such as `.not()` on it no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.(?:not|toExpr|accept|rewrite|fold|collectColumnRefs|collectParamRefs|baseColumnRef)\('
  - id: predicate-result-is-not-a-node
    summary: |
      A predicate operation called on an ORM field no longer returns a syntax-tree node; an annotation as `AnyExpression` no longer compiles, and a cast to a node class such as `OperationExpr` or an `instanceof` check must take the node from `buildAst()` first.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox)\()[\s\S]*\b(?:AnyExpression|OperationExpr)\b'
  - id: value-result-comparison-is-a-condition
    summary: |
      A comparison on the result of a value operation, such as `p.title.fullTextRank(q).gt(0.1)`, returns an expression of the contract's boolean codec where it returned a syntax-tree node; a comparison on a field changes the same way.
  - id: inferred-condition-type
    summary: |
      A variable or array whose type TypeScript inferred from one condition refuses a later condition of another nullability, or a node such as a relation filter.
  - id: fns-and-or-typed-by-predicate-results
    summary: |
      `fns.and` and `fns.or` count a predicate result among their operands with its own nullability, so their result may be typed not nullable.
---

# An operation called on an ORM field returns an expression

This concerns extension code that calls an operation on a field of the ORM's model accessor, the first parameter of a `where` or `orderBy` callback. The body of a collection method the extension contributes is such code. The operations an extension declares, and how it declares them, do not change.

An operation called as a method on a field, as in `where((p) => p.title.ilike('%x%'))`, now returns an expression: an object with `returnType` and `buildAst()`. What else it has depends on the codec the operation declares for its result:

| Operations | Kind | Before | Now |
| --- | --- | --- | --- |
| `ilike`, `fullTextMatches` (Postgres); `dwithin`, `contains`, `within`, `intersects`, `intersectsBbox` (PostGIS) | predicate: the codec is boolean | a syntax-tree node, of type `AnyExpression` | `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` (`true` on a nullable field), whose only method is `buildAst()` |
| `fullTextRank`, `fullTextHeadline` (Postgres); `cosineDistance`, `cosineSimilarity` (pgvector); `distance`, `distanceSphere` (PostGIS) | value: any other codec | an object with `asc()`, `desc()` and the comparison methods of the codec, such as `eq` and `gt`, which return nodes | `CodecField<Contract, 'pg/float4@1', false>` for `fullTextRank`: the type a model field of the codec has, whose comparison methods return expressions of the boolean codec |

- A syntax-tree node, or node, is a value of the type `AnyExpression`; an expression is a value with `returnType` and `buildAst()`, which returns its node.
- `CodecField` comes from `@prisma/orm-family-sql/orm-client`, and `Contract` is the type of an emitted `contract.d.ts`; code generic over the contract leaves such a result unannotated.
- A value result also has the operations registered for its codec, as in `p.title.fullTextHeadline(q).ilike('%<b>%')`. On a nullable field it is nullable: `true` as the third argument of `CodecField`.
- An operation another extension registers follows the same rule when the contract has its result codec. The functions of `fns`, such as `fns.ilike(...)`, do not change.

This code keeps compiling and builds the same SQL:

- returning a predicate result from a `where` callback, and `asc()` or `desc()` of a value result from an `orderBy` callback;
- passing a predicate result, or a comparison on a value result, to `and`, `or` and `not` from `@prisma/orm-family-sql/orm-client`, or to `fns.and` and `fns.or`, the functions a callback receives as `fns` in its second argument; the type of their result can change, as `and-or-not-return-conditions` and `fns-and-or-typed-by-predicate-results` say.

## `predicate-result-has-no-node-methods`

Replace `.not()` on a predicate result with the `not` that `@prisma/orm-family-sql/orm-client` exports; `fns` has no `not`:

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

- A cast to a node class, such as `OperationExpr` from `@prisma/orm-family-sql/relational-core/ast`, no longer compiles, and a cast through `unknown` compiles and fails when it runs: cast the node instead.

  ```ts
  // before: const op = p.title.ilike('%x%') as OperationExpr;
  const op = p.title.ilike('%x%').buildAst() as OperationExpr;
  ```

- A variable annotated `AnyExpression` that holds a predicate result: remove the annotation, or annotate with `Expression` from `@prisma/orm-family-sql/builder/types`, with `nullable: true` when the field is nullable. `pg/bool@1` is the codec these Postgres and PostGIS operations declare; for another operation, use the codec it declares.

  ```ts
  import type { Expression } from '@prisma/orm-family-sql/builder/types';

  // before: const matches: AnyExpression = p.title.ilike('%x%');
  const matches: Expression<{ codecId: 'pg/bool@1'; nullable: false }> = p.title.ilike('%x%');
  ```

- A function whose parameter is typed `AnyExpression` and that receives a predicate result: pass the node, as in `walk(p.title.ilike('%x%').buildAst())`, or type the parameter as `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, which takes both nullabilities, and call `buildAst()` on it where the body needs the node.

Then:

- A file can match only because it names `AnyExpression` and calls something unrelated, such as `element.contains(other)`; change only results of operations called on ORM fields. A file also still matches after it is rewritten, because the rewrites keep `OperationExpr` or `AnyExpression`, as in `p.title.ilike('%x%').buildAst() as OperationExpr`; such a match needs no further change.
- The detection does not find a cast to, or an `instanceof` check against, a node class other than `OperationExpr`. Search the files that call the operations in the table for `instanceof` and `as` followed by a name ending in `Expr`, such as `BinaryExpr`.
- Remove an import that is no longer used.

## `value-result-comparison-is-a-condition`

A comparison on a value result, such as `p.title.fullTextRank(q).gt(0.1)`, is now an expression of the contract's boolean codec, nullable when the result is, as a comparison on a field is. Apply `field-comparison-is-a-condition` to it; the detection pattern of that entry finds a node method or member read directly on such a comparison, but not a cast. A test that casts it through `unknown` to a node class, such as `(rank.lt(1) as unknown as BinaryExpr).left` with `const rank = p.title.fullTextRank(q)`, compiles and fails when it runs; cast the node instead, as in `(rank.lt(1).buildAst() as BinaryExpr).left`. Search the files that call the value operations in the table for `as unknown as` followed by a name ending in `Expr`.

## `inferred-condition-type`

A field comparison and a predicate result are now typed conditions with a nullability. A variable or array whose type TypeScript inferred from one of them refuses a later condition of another nullability, or a node such as a relation filter:

```ts
// title is not nullable, embedding is
// before: const conds = [p.title.ilike('%a%')];
const conds: Condition<Contract>[] = [p.title.ilike('%a%')];
conds.push(p.embedding.eq([1, 2, 3]), p.comments.some());
// keep compiling unannotated, since the type is inferred from all elements or branches:
const both = [p.title.ilike('%a%'), p.embedding.eq([1, 2, 3])];
const either = flag ? p.title.ilike('%a%') : p.embedding.eq([1, 2, 3]);
```

Annotate the variable `Condition<Contract>` or the array `Condition<Contract>[]`, with `Condition` from `@prisma/orm-family-sql/orm-client`. An array that starts empty, `const conds = []`, and is filled with `push` before it is used keeps compiling too. Code generic over the contract annotates `Condition<Contract<SqlStorage>>`, as `and-or-not-return-conditions` says. This change has no detection pattern; the TypeScript compiler reports each place.

## `fns-and-or-typed-by-predicate-results`

A predicate result among the operands of `fns.and` or `fns.or` counts with its own nullability, as a field comparison does in `fns-and-or-typed-by-comparisons`, whose detection pattern finds these calls too. `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on fields that are not nullable is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`, where it was `nullable: true` in the last release. Where code asserts or annotates such a result with `nullable: true`, change it to the nullability its operands give, or leave the type to inference.
