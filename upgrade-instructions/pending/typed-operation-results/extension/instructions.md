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
      A comparison on the result of a value operation, such as `p.title.fullTextRank(q).gt(0.1)`, returns an expression of the contract's boolean codec, not a syntax-tree node, as a comparison on a field does.
  - id: inferred-condition-type
    summary: |
      A variable or array whose type TypeScript inferred from one condition refuses a later condition of another nullability, or a node such as a relation filter.
  - id: fns-and-or-typed-by-predicate-results
    summary: |
      `fns.and` and `fns.or` count a predicate result among their operands with its own nullability, so their result may be typed not nullable.
---

# An operation called on an ORM field returns an expression

This concerns extension code that calls an operation on a field of the ORM's model accessor, the first parameter of a `where` or `orderBy` callback; a collection method that an extension contributes is such code. The operations an extension declares, and how it declares them, do not change.

An operation called as a method on a field, as in `where((p) => p.title.ilike('%x%'))`, now returns an expression: an object with `returnType` and `buildAst()`. What else it has depends on the codec the operation declares for its result:

| Operations | Kind | Before | Now |
| --- | --- | --- | --- |
| `ilike`, `fullTextMatches` (Postgres); `dwithin`, `contains`, `within`, `intersects`, `intersectsBbox` (PostGIS) | predicate: the codec is boolean | a syntax-tree node, of type `AnyExpression` | `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`, whose only method is `buildAst()` |
| `fullTextRank`, `fullTextHeadline` (Postgres); `cosineDistance`, `cosineSimilarity` (pgvector); `distance`, `distanceSphere` (PostGIS) | value | an object with the comparison methods of the codec, such as `eq` and `gt`, which return nodes, and `asc()` and `desc()` | the `CodecField` of the codec, the type a model field of that codec has, such as `CodecField<Contract, 'pg/float4@1', false>` for `fullTextRank`; its comparison methods return conditions |

`CodecField` comes from `@prisma/orm-family-sql/orm-client`, and `Contract` is the type of an emitted `contract.d.ts`; code generic over the contract leaves such a result unannotated. A value result keeps its comparison methods, `asc()` and `desc()`, and also has the operations registered for its codec, as in `p.title.fullTextHeadline(q).ilike('%<b>%')`. On a nullable field, either kind of result is nullable: `nullable: true` in the expression, `true` as the third argument of `CodecField`. An operation another extension registers follows the same rule when the contract has its result codec. The functions of `fns`, such as `fns.ilike(...)`, do not change.

This code keeps compiling and builds the same SQL:

- returning a predicate result from a `where` callback, and `asc()` or `desc()` of a value result from an `orderBy` callback;
- passing a predicate result, or a comparison on a value result, to `and`, `or` and `not` from `@prisma/orm-family-sql/orm-client`, or to `fns.and` and `fns.or`, the functions a callback receives as `fns` in its second argument; the type of their result can change, as `fns-and-or-typed-by-predicate-results` says.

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

- A cast to a node class, such as `OperationExpr` from `@prisma/orm-family-sql/relational-core/ast`: cast the node instead.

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

- A function whose parameter is typed `AnyExpression` and that receives a predicate result: pass the node, as in `walk(p.title.ilike('%x%').buildAst())`, or type the parameter as `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, which takes both nullabilities.

Then:

- A file can match only because it names `AnyExpression` and calls something unrelated, such as `element.contains(other)`; change only results of operations called on ORM fields.
- The detection does not find a cast to, or an `instanceof` check against, a node class other than `OperationExpr`. Search the files that call the operations in the table for `instanceof` and `as` followed by a name ending in `Expr`, such as `BinaryExpr`.
- Remove an import that is no longer used.

## `value-result-comparison-is-a-condition`

A comparison on a value result, such as `p.title.fullTextRank(q).gt(0.1)`, is now an expression of the contract's boolean codec, nullable when the result is, as a comparison on a field is. Rewrite code that uses it as a node as the entry `field-comparison-is-a-condition` of the `field-conditions` instructions says; its detection also finds such a comparison. A test that casts it to a node class, such as `(rank.lt(1) as BinaryExpr).left`, compiles and fails when it runs; read `rank.lt(1).buildAst()` instead.

## `inferred-condition-type`

A field comparison and a predicate result are now typed conditions with a nullability. A variable or array whose type TypeScript inferred from one of them refuses a later condition of another nullability, and a node such as a relation filter:

```ts
// before: const conds = [p.title.ilike('%a%')]; conds.push(p.embedding.eq([1, 2, 3]));
const conds: Condition<Contract>[] = [p.title.ilike('%a%')];
conds.push(p.embedding.eq([1, 2, 3]), p.comments.some());
```

Annotate the variable `Condition<Contract>` or the array `Condition<Contract>[]`, with `Condition` from `@prisma/orm-family-sql/orm-client`. A list written in one array literal, a ternary and an array that starts empty keep compiling. This change has no detection pattern; the TypeScript compiler reports each place.

## `fns-and-or-typed-by-predicate-results`

A predicate result among the operands of `fns.and` or `fns.or` counts with its own nullability, as a field comparison does since `fns-and-or-typed-by-comparisons` of the `field-conditions` instructions. `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on fields that are not nullable is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`, where it was `nullable: true` in the last release. Where code asserts or annotates such a result with `nullable: true`, change it to the nullability its operands give, or leave the type to inference.
