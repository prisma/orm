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
      `and`, `or` and `not` from `@prisma/orm-family-sql/orm-client` return an expression of the operands' codec when every operand is declared one, and are typed as a node or such an expression for a spread or for operands declared `Condition<Contract>`; `AndExpr`, `OrExpr` and node members on their result may no longer compile.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:and|or|not)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|exprs\b|kind\b|expr\b)'
        - '\b(?:AndExpr|OrExpr)\b'
  - id: condition-takes-the-contract
    summary: |
      `Condition` and `WhereCallbackResult` from `@prisma/orm-family-sql/orm-client` take the contract, as `Condition<Contract>`; a use without a type argument no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\b(?:Condition|WhereCallbackResult)\b(?!\s*<)'
  - id: where-takes-only-boolean-conditions
    summary: |
      A `where` callback and the predicate of `some`, `every`, `none` and `count` must return a syntax-tree node or an expression of the contract's boolean codec; an expression of another codec, such as a text field, no longer compiles.
  - id: fns-and-or-typed-by-comparisons
    summary: |
      `fns.and` and `fns.or` with a field comparison as an operand are typed by that comparison's nullability, where they were typed nullable.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bfns\.(?:and|or)\('
---

# Comparisons on fields and `and`, `or`, `not` are typed conditions

## `field-comparison-is-a-condition`

A comparison method on a field of the model accessor (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `notIn`, `isNull`, `isNotNull`) returns an expression of the contract's boolean codec, such as `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`. It is nullable when the field or the operand is nullable; `isNull()`, `isNotNull()` and `eq(null)` are never nullable. `where`, `and`, `or`, `not`, `fns.and` and `fns.or` take it as they took the node, and the SQL does not change.

The value no longer has the methods and members of a syntax-tree node:

- Replace `p.id.eq(1).not()` with `not(p.id.eq(1))`, importing `not` from `@prisma/orm-family-sql/orm-client` or the `orm-client` path of your target's package.
- Where code reads the node, such as `.kind`, `.left`, `.right` or `.op`, or compares the result with a node in a test, call `.buildAst()` on the result first: `expect(p.id.eq(1).buildAst()).toEqual(...)`.
- An annotation of the result as `AnyExpression` no longer compiles. Annotate it as `Condition<Contract>` (see `condition-takes-the-contract`), or leave the type to inference.

A predicate operation such as `p.title.ilike('%x%')` and a relation filter such as `p.posts.some()` still return a node.

## `and-or-not-return-conditions`

What `and`, `or` and `not` return is decided by the declared types of their operands:

- Every operand declared an expression, such as a field comparison or a condition from `fns`: `and` and `or` return an expression of the operands' codec, nullable when an operand is, and `not(x)` returns an expression with the codec and nullability of `x`. An annotation of the result as `AndExpr`, `OrExpr` or `AnyExpression`, and a read of `.exprs` or `.kind`, no longer compile. Annotate it as `Condition<Contract>`, and call `.buildAst()` to read the node.
- An operand declared a node, such as `p.posts.some()`, or no operand: a node, `AndExpr`, `OrExpr` or `AnyExpression`, as before.
- A spread of an array, as in `and(...conditions)`, or operands declared `Condition<Contract>`: the result is typed as the node or the expression, since either can be the value. A method of a node on it no longer compiles: write `not(and(...conditions))`, not `and(...conditions).not()`. `where`, a relation filter and `and`, `or`, `not` accept the result as it is.

## `condition-takes-the-contract`

`Condition` and `WhereCallbackResult` take the contract's type: `Condition<Contract>` and `WhereCallbackResult<Contract>`, with `Contract` from the contract's `contract.d.ts`. Add the type argument to each use, such as a reusable condition annotated `(p: ModelAccessor<Contract, 'Post'>): Condition<Contract> => p.views.gt(100)`.

## `where-takes-only-boolean-conditions`

A `where` callback, the predicate of a relation's `some`, `every`, `none` and `count`, the `where` of a fragment body and the filter of a relation mutation must return a syntax-tree node or an expression of the contract's boolean codec. A boolean field, such as `where((p) => p.published)`, is accepted. A callback that returns an expression of another codec, such as `where((p) => p.title)` or `where((p) => and(p.title))`, no longer compiles; it had no meaning as a filter. Return a comparison instead, such as `where((p) => p.title.neq(''))`.

## `fns-and-or-typed-by-comparisons`

`fns.and` and `fns.or` with a field comparison as an operand were typed nullable, because the comparison was a node. They are now typed by the comparison's nullability, so `fns.and(p.views.gt(1), p.id.eq(2))` on fields that are not nullable is `Expression<{ codecId: 'pg/bool@1'; nullable: false }>`. Where code asserts or annotates such a result with `nullable: true`, change it to the nullability the operands give, or to `nullable: boolean`.
