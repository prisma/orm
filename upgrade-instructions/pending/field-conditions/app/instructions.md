---
changes:
  - id: field-comparison-is-a-condition
    summary: |
      A comparison on a field of the ORM's model accessor, such as `p.views.gt(100)`, returns an expression of the contract's boolean codec, not a syntax-tree node; a node method or member read on it no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.(?:eq|neq|gt|gte|lt|lte|like|in|notIn|isNull|isNotNull)\([^()]*\)\s*\.(?:not\(|kind\b|left\b|right\b|op\b|expr\b|accept\(|rewrite\()'
  - id: and-or-not-return-conditions
    summary: |
      `and`, `or` and `not` from `@prisma/orm-family-sql/orm-client` return an expression when every operand is typed as an expression, and a node or an expression when the operands are a spread or typed `Condition<Contract>`; `AndExpr`, `OrExpr` and node methods or members on such a result no longer compile.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:and|or|not)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|exprs\b|kind\b|expr\b)'
        - '\b(?:AndExpr|OrExpr)\b'
        - '\bParameters<typeof (?:and|or)>'
  - id: condition-takes-the-contract
    summary: |
      `Condition` and `WhereCallbackResult` from `@prisma/orm-family-sql/orm-client` take the contract, as `Condition<Contract>`; a use without a type argument no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\b(?:Condition|WhereCallbackResult)\b(?!\s*<)'
  - id: where-takes-only-boolean-conditions
    summary: |
      A `where` callback, the filter callback of `first` and `firstOrThrow`, the predicate of `some`, `every`, `none` and `count`, the `where` of a fragment body and the `where` of a nested relation write return a syntax-tree node or an expression of the contract's boolean codec; an expression of another codec, such as a text field, does not compile.
  - id: fns-and-or-typed-by-comparisons
    summary: |
      `fns.and` and `fns.or` count a field comparison among their operands with the comparison's own nullability, so their result may be typed not nullable.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bfns\.(?:and|or)\('
---

# Comparisons on fields and `and`, `or`, `not` are typed conditions

In the examples, `p` is the model accessor a `where` callback receives, as in `db.Post.where((p) => p.views.gt(100))`. `Condition`, `WhereCallbackResult`, `ModelAccessor`, `and`, `or` and `not` come from `@prisma/orm-family-sql/orm-client`, or from the `orm-client` path of your target's package, such as `@prisma/orm-postgres/orm-client`. Two kinds of value appear below. A syntax-tree node, or node, is a value of the type `AnyExpression`, such as `AndExpr` or `OrExpr`; `AnyExpression` is a node type, although it is named like an expression. An expression is a value of the type `Expression<{ codecId: …; nullable: … }>`, exported by `@prisma/orm-family-sql/relational-core/expression`; its `buildAst()` returns its node. The contract's boolean codec is `pg/bool@1` on Postgres, `mysql/boolean@1` on MySQL and MariaDB, and `sqlite/boolean@1` on SQLite.

## `field-comparison-is-a-condition`

A comparison method on a field (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `notIn`, `isNull`, `isNotNull`) returns an expression of the contract's boolean codec, such as `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`. It is nullable when the field or the argument is nullable, so `p.views.gt(1)` on a field that is not nullable has `nullable: false`, and on a nullable field `nullable: true`. `isNull()`, `isNotNull()`, `eq(null)` and `neq(null)` are never nullable. `where`, `and`, `or`, `not`, `fns.and` and `fns.or` accept it where they accepted the node, and the SQL does not change. The type of their result changes, as `and-or-not-return-conditions` and `fns-and-or-typed-by-comparisons` say.

The value no longer has the methods and members of a node:

- Replace `p.id.eq(1).not()` with `not(p.id.eq(1))`.
- Where code reads the node, such as `.kind`, `.left`, `.right`, `.op`, `.accept(...)` or `.rewrite(...)`, passes the result where a node is expected, or compares the result with a node in a test (a comparison that compiles and fails when the test runs), call `.buildAst()` on the result first: `AndExpr.of([p.id.eq(1).buildAst()])`, `expect(p.id.eq(1).buildAst()).toEqual(...)`.
- An annotation of the result as `AnyExpression` no longer compiles. Leave the type to inference, or annotate it as `Condition<Contract>` (see `condition-takes-the-contract`) where the code only passes it on. A `Condition<Contract>` may be a node, so it has no `buildAst()`.

A relation filter such as `p.posts.some()` still returns a node. A predicate operation that a target or extension registers, such as `p.title.ilike('%x%')`, returns an expression, as the `typed-operation-results` instructions describe.

## `and-or-not-return-conditions`

What `and`, `or` and `not` return depends on the types TypeScript gives their operands where they are called:

| Operands | Result |
| --- | --- |
| Each operand written as its own argument and typed as an expression, as in `and(p.views.gt(1), p.id.eq(2))` | An expression of the operands' codec, nullable when an operand is. `not(x)` has the codec and nullability of `x`. |
| An operand typed as a node, as in `and(p.posts.some(), p.id.eq(2))`, or no operand | A node: `AndExpr`, `OrExpr`, or `AnyExpression` for `not`, as before. |
| Otherwise: a spread of an array variable of comparisons or conditions with no typed operand before it, as in `and(...conditions)`, or operands typed `Condition<Contract>`, with no operand typed as a node | A node or an expression, since either can be the value. |

- For the first row, an annotation of the result as `AndExpr`, `OrExpr` or `AnyExpression`, a read of `.exprs` or `.kind`, and `.not()` no longer compile; write `not(and(a, b))` for `and(a, b).not()`. Leave the type to inference and call `.buildAst()` on the result to read the node, or annotate it as `Condition<Contract>` where the code only passes it on.
- For the third row, a method or member of a node on the result no longer compiles, and `.buildAst()` does not compile on it either. Write `not(and(...conditions))`, not `and(...conditions).not()`, and pass the result to `where`, a relation filter, `and`, `or` or `not`, which accept it as it is. Code that needs the node, and has a fixed number of operands typed as expressions, passes them as separate arguments, so the first row applies, and calls `.buildAst()` on the result.
- `Parameters<typeof and>[number]` and `Parameters<typeof or>[number]` are `unknown`, because the last signature of each takes its operands as a type parameter. Where code used them as the type of a condition, write `Condition<Contract>` instead, with `Contract` from your `contract.d.ts`, or, where the code is not tied to one contract, `Condition<Contract<SqlStorage>>` with `Contract` from `@prisma/orm-framework/contract/types` and `SqlStorage` from `@prisma/orm-family-sql/contract/types`.

## `condition-takes-the-contract`

`Condition` and `WhereCallbackResult` take the contract's type: `Condition<Contract>` and `WhereCallbackResult<Contract>`, with `Contract` from the contract's `contract.d.ts`. Add the type argument to each use, such as a reusable condition annotated `(p: ModelAccessor<Contract, 'Post'>): Condition<Contract> => p.views.gt(100)`.

## `where-takes-only-boolean-conditions`

These callbacks must return a node or an expression of the contract's boolean codec:

- a `where` callback;
- the filter callback of `first` and `firstOrThrow`, and of `prepared.first` and `prepared.firstOrThrow`;
- the predicate of a relation's `some`, `every`, `none` and `count`;
- the `where` of a fragment body;
- the `where` of a nested relation write.

A boolean field, such as `where((p) => p.published)`, is accepted. A callback that returns an expression of another codec, such as `where((p) => p.title)` or `where((p) => and(p.title))`, does not compile. Return a comparison instead, such as `where((p) => p.title.neq(''))`. This change has no detection pattern; the TypeScript compiler reports each such callback.

## `fns-and-or-typed-by-comparisons`

The result of `fns.and` and `fns.or` is nullable when an operand is. A field comparison among the operands counts with its own nullability, as an expression does, so `fns.and(p.views.gt(1), p.id.eq(2))` on fields that are not nullable is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`. Where code asserts or annotates such a result with `nullable: true`, change it to the nullability its operands give, or leave the type to inference.
