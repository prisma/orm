# orm-update-expressions — expressions in SQL ORM updates

## Purpose

Let an application developer set a column from the row's current state (another column, an operation on a column, a counter increment) in one `UPDATE` statement through the ORM, with TypeScript rejecting a value the column cannot hold. Today an ORM update takes plain values only, so such a write needs a read followed by a write, which is not atomic, or a switch to the SQL query builder.

## At a glance

```prisma
model Post {
  id       Int     @id
  title    String
  subtitle String?
  slug     String
  views    Int
  popular  Boolean
  author   User    @relation(fields: [authorId], references: [id])
  authorId Int
}
```

```ts
const db = postgres({ contract, url }).orm.public;

await db.Post.where({ id }).update((p) => ({
  title: 'New title',          // plain value, as in the object form
  slug: p.title,               // value of another column
  views: p.views.add(1),       // numeric operation
  popular: p.views.gt(100),    // condition
}));

await db.Post.where({ id }).updateAll((p, { fns }) => ({
  views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
}));

await db.User.where({ id: userId }).update({
  posts: (posts) =>
    posts.where({ published: false }).updateAll((post) => ({ slug: post.title })),
});
```

What a value position rejects at compile time:

| Returned object | Why it is rejected |
|---|---|
| `{ views: p.title }` | different codec |
| `{ title: p.subtitle }` | nullable expression into a non-null column |
| `{ status: p.role }`, two different enums | different enum, although both use the same codec id |
| `{ popular: p.subtitle.like('Draft%') }` | nullable condition into a non-null column |

The project delivers three capabilities:

1. **The callback form of update**, on `update`, `updateAll`, `updateAndCount` and the nested `update` / `updateAll` of a relation callback. It includes making the result of an operation on a field an expression that can be used as a value and chained.
2. **Numeric operations** (`add` and its siblings), declared by each SQL target and available on every field whose codec has the `numeric` trait.
3. **Typed conditions.** A condition is an expression of the target's boolean codec with a known nullability, in the SQL query builder and the ORM, so it can be the value of a boolean column.

The snippets above are illustrative. Before a slice treats one as fact, it re-verifies it against the shipped code.

## Decisions

1. **The update functions gain a callback overload. The object form of `update`, `updateAll` and `updateAndCount` takes the values the callback returns, so its types accept an expression; its behaviour does not change, except as decision 10 states.** The operator decided this on 2026-12-03, in the walkthrough of slice 5: one type serves both forms. Until then the object form's types refused an expression. `upsert` and `create` still take plain values only. The callback receives `(model, { fns, indexes })`, the same two arguments a `where` callback receives. The SQL query builder already has this form for `table.update(...)` ([`table-proxy.ts`](../../packages/2-sql-family/4-lanes/sql-builder/src/types/table-proxy.ts)), and the ORM's `UpdateAst.set` already holds expressions; only the ORM's input path turns every value into a bound parameter.

2. **The callback returns the same object the object form takes, with each scalar field widened to a plain value or an expression.** Relation callbacks stay allowed in top-level `update`. Rejected: expressions only, as in the SQL query builder's callback. It would force the user to wrap every literal as soon as one column is computed.

3. **`model` is the same accessor `where` receives on that collection.** One accessor type serves `where`, `orderBy` and `update`, so a helper typed against `ModelAccessor<Contract, 'Post'>` works in all three, and the implementation reuses the accessor the ORM already builds. Relation members are present. A to-one relation's fields return an order, which fits no value position. `count()` returns an order today, and the `relation-count-value` slice makes it an expression a value position accepts. `some`, `every` and `none` return a condition, which fits a boolean column (decision 17). Rejected: an accessor with scalar fields only, which adds a second type to prevent a mistake the types already prevent.

4. **A value position accepts an expression when three things match.**
   - The codec id is the column's.
   - A non-null column takes only an expression typed `nullable: false`.
   - The enum is the column's. This uses the type-only `input` member of `ScopeField`, which comparisons already use to tell enums apart.

   Type parameters (length, precision, vector dimension) are not checked; the database's assignment rules decide. Rejected: codec id only, as in the SQL query builder. Every enum shares `pg/enum@1`, so `status: p.role` would compile and fail in the database, and a nullable expression in a `NOT NULL` column would fail on the first row that is `NULL`.

5. **The result of a non-predicate operation on a field is an expression.** Today it is an object with comparison methods only: it has no `buildAst`, no `returnType` and no operations of its own, in the types ([`types.ts`](../../packages/3-extensions/sql-orm-client/src/types.ts), `QueryOperationMethod`) and at run time ([`model-accessor.ts`](../../packages/3-extensions/sql-orm-client/src/model-accessor.ts), `createExtensionMethodFactory`). After this project it has what a field of the operation's return codec has: the expression protocol, the comparison methods, and the operations registered for that codec. The change also reaches `where` and `orderBy`, because they receive the same accessor. A predicate operation returns a condition (decision 17), and the nullability of every operation's result follows decision 18.

6. **A value that reads a field stored in a variant's separate table is compiled as a subquery.** On a collection narrowed with `.variant(...)`, the accessor has the variant's own fields. When the variant keeps them in its own table, `UPDATE task SET title = feature.feature_name` is not valid SQL, so the value becomes a subquery on the variant's table matched to the updated row by primary key. The ORM already wraps a mutation's filter this way (`countMutationWhere` in [`mutation-statements.ts`](../../packages/3-extensions/sql-orm-client/src/mutation-statements.ts)). When the variant's fields are in the base model's table, the read needs no subquery.
   - Accepted consequence: a row with no matching variant row gets `NULL` from the subquery.
   - Accepted consequence: variant fields can be read in a value but still cannot be written through `update`, which takes the base model's fields only.
   - Rejected: refusing the read at run time; refusing it in the types (a second accessor type for one case); removing variant fields from the accessor in `update` (differs from `where` on every variant collection).

7. **The ORM sends the assignments as the callback returned them and leaves evaluation order to the database.** MySQL and MariaDB evaluate `SET` left to right, so `({ title: p.slug, slug: p.title })` swaps the two columns on Postgres and SQLite and writes the old `slug` to both on MySQL. Making databases behave alike is not the ORM's job. Rejected: refusing a read of a column the same update assigns on such databases; reordering the assignments.

8. **A nested `update` / `updateAll` callback receives the related model's accessor only.** The parent row's fields are not reachable inside it: setting a child column from a parent column needs an `UPDATE` that reads two tables, which the statement graph does not build. The existing rule that a nested update cannot set the column linking the row to its parent applies to both forms.

9. **Numeric operations are declared by each SQL target (decision 11), dispatched on the `numeric` trait, and delivered as their own slice.** No target registers an arithmetic operation today. Until that slice lands, the callback form is usable with column copies, existing operations whose return codec matches, and `fns.raw` with a declared return codec.

10. **A value that has a `buildAst` method is an expression, in the callback form and in the object form.** The ORM decides between SQL and a bound parameter with that one check, where it builds the `SET` clause. The object form's types of `update`, `updateAll` and `updateAndCount` accept an expression (decision 1, as amended on 2026-12-03), and it is rendered as SQL. The object form of `upsert` refuses one in its types, so there it is reached only through a cast. Data parsed from JSON, a form or a database row cannot have a method, so it is still bound. `create` and `upsert` bind every value. Rejected, after it was built: wrapping a callback's expressions in a class private to the package, so that the object form always bound its values. It added a class and a pass over the values to guard against a value only the application's own code can construct.

11. **Each SQL target declares its numeric operations, and an operation builds a binary node. The SQL family contributes no operation.** The operator decided both on 2026-12-03, in the review of slice 9's pull request; they replace the first form of this decision.
    - The Postgres, SQLite and MySQL targets each declare `add`, `subtract`, `multiply` and `divide`, and the SQLite and MySQL targets also `integerDivide`, in their own `queryOperations` and `queryOperationTypes` slots. MariaDB uses the MySQL target's definitions. The three shared names are written out in each target.
    - The relational core exports what a target needs to declare one: the entry type of a numeric operation and the function that builds its run-time entry.
    - An operation builds a `BinaryExpr`. `BinaryOp` stays one union and gains `add`, `subtract`, `multiply`, `divide` and `integerDivide`.
    - `BinaryOp` is an open set of values, written with `NonExhaustive`; the operator decided this on 2026-12-04. Its entry in `packages/9-public/value-sets.json` had declared it closed, with no value added in 8.x. A renderer refuses an operator it has no SQL token for (`RUNTIME.AST_UNSUPPORTED`), and that one rule is what refuses `integerDivide` on Postgres and SQLite.
    - The target's entry builds the whole tree of its operation, casts included: SQLite's `divide` is a `divide` node over a cast of its left side to `REAL`, and SQLite's `integerDivide` a `divide` node over a cast of its right side to `INTEGER`. An adapter maps an operator to its SQL token and renders the nodes it is given; it adds no cast and decides nothing about division.
    - `integerDivide` in `BinaryOp` is MySQL's `DIV`.
    - The three adapters render an arithmetic binary expression as `(left op right)`, in its own parentheses, and wrap an operation or raw SQL expression that is an operand of one. Every other node kind, comparisons included, renders as before. On 2026-12-04 the operator had every expression rendered in its own parentheses and the adapters' grouping logic removed; on 2026-12-07 the operator reverted that, because it changed the SQL text of most queries and of the checks stored in migrations, and made a raw fragment such as `DISTINCT x` passed to `fns.count` fail.

    Division differs by target because `/` computes a different kind of result on each database (decision 13).

    - Accepted consequence: the five new members and the open form of `BinaryOp` are breaks of the published API against the last release, because every syntax-tree class reaches `BinaryExpr` through its visitor and rewriter members. They are recorded in the packages' `api-breaks.json`.
    - Accepted consequence: an extension's operation named `add`, `subtract`, `multiply`, `divide` or `integerDivide` is refused when the client starts, on any codec. The five are reserved target operation names (#31320), and an entry without `self` is called only as `fns.<name>`.
    - Postponed by the operator on 2026-12-04: opening the unions of syntax-tree classes (`AnyExpression` and the others). They stay closed, because each kind has a required method on the visitor interfaces users implement.

    - Accepted consequence: the `contract.d.ts` of a SQLite, MySQL or MariaDB contract gains its target's operation types, 18 files in this repo, and an application on those targets re-emits its contract to get the types. A Postgres contract does not change.
    - Accepted consequence: a SQL target that does not declare the operations has no arithmetic, and nothing fails to compile.
    - Accepted consequence: the internal helpers that take a `BinaryOp` to build a comparison, in the relational core and in the ORM, accept an arithmetic operator by type.
    - Replaced: the SQL family contributing `add`, `subtract` and `multiply` itself, through a registration in `createExecutionContext`, the family's type in every emitted `contract.d.ts`, a slot on the family pack and a re-export in every types module. Slice 9 implemented it and removed it in review. It changed every SQL contract and broke every types module outside this repo, to save three lines in each target.
    - Replaced: an `OperationExpr` with a lowering template that each adapter renders by substitution. Slice 9 implemented it and replaced it in review; the operator chose nodes the adapters know the structure of.

12. **An operation whose result depends on the field it is called on declares its method form as a second generic signature.** The operator decided this on 2026-12-03, in the review of slice 9's pull request. The `impl` of such an operation is a generic function type written directly, as any other entry's `impl` is. `QueryOperationTypeEntry` ([`types.ts`](../../packages/2-sql-family/1-core/contract/src/types.ts)) gains one optional type-only member, `method`: the same signature with a `this` parameter in place of the first argument. One of the two overloads of `add`, as a sketch:

    ```ts
    type Add<CT> = {
      readonly impl: <C extends NumericCodecId<CT>, N extends boolean>(
        self: Expression<{ codecId: C; nullable: N }>,
        other: CodecExpression<C, false, CT>,
      ) => Expression<{ codecId: C; nullable: N }>;
      readonly method?: <C extends NumericCodecId<CT>, N extends boolean>(
        this: Expression<{ codecId: C; nullable: N }>,
        other: CodecExpression<C, false, CT>,
      ) => Expression<{ codecId: C; nullable: N }>;
    };
    ```

    - The ORM puts `method` on a field unchanged. TypeScript infers the codec id and the nullability from the field at the call.
    - The ORM's `fns` uses the `impl` of such an operation unchanged, as the SQL query builder does.
    - No lane reads the parameters or the result of a generic signature. An operation without `method` is typed as today, so no existing operation changes.
    - Slice 9 writes `impl` only. Slice 10 adds `method` to the entry type and to the numeric operations of the targets.

    Open, for the operator at the start of slice 10: decision 5 gives the result of an operation what a field of its return codec has, and a lane cannot add that to the result of a generic signature it uses unchanged. A model of the types shows one way. Both signatures take one more type parameter for the kind of value the first argument is, inferred from a type-only member that ORM fields carry, and the result is a value of that kind: a plain expression in the SQL query builder, an ORM value in the ORM. Without that parameter the result of a numeric operation in the ORM is a plain expression, which is a value for an update but has no `asc()`, `desc()`, comparison or further operation method. The model compiles; it was not checked against the real types.

    - Accepted consequence: the signature is written twice, once for each call form. TypeScript cannot derive one form from the other.
    - Replaced: the declaration as a type function of the field, an interface whose `method` member reads `this['codecId']` and `this['nullable']`, held in an optional member of the entry, with a helper type that derives the generic `impl` from it. Slice 9 implemented it and removed it in review. The operator's reason: the operation registry holds `impl` as a function type so that an operation can be generic.
    - Rejected: the ORM derives the field method from a generic `impl`. TypeScript 5.9 substitutes each type parameter's constraint when a conditional type reads a generic function's arguments or return type, also when the first argument is fixed, so `p.views.add(1)` would be typed as any numeric codec.
    - Rejected: a table of method signatures by codec id, which the ORM would look the field's codec up in.
    - Rejected: one signature whose call form is a parameter of its type alias, with the first argument written through two helper types.
    - Rejected: numeric methods built into the ORM client beside the comparison methods, with `add` in `BuiltinFunctions`. Nothing would be registered, and a later operation that returns the codec of the field it is called on would have the same problem.

    Amended by #31490, before slice 10: `fns.add(p.views, 1)` in the ORM was typed over every numeric codec, so it was not a value for `views` in an update. The ORM's `fns` now types the numeric operations as follows; slice 10 builds on this or replaces it, and does not add a second type-only member for the same purpose.

    - `NumericOperationEntry` in `relational-core` takes a third type parameter, `Result`, intersected with each result of `impl`. A target leaves it `unknown`, so the SQL query builder's types are unchanged. The overloads stay written inline in the entry: written as a separate alias, the impl of a TypeScript-built contract and the emitted one compared different in the contract parity test, as their codec types are different types with the same structure.
    - `NumericOperationEntry` carries a type-only, optional member `numericResultCodecIds` that marks the entry as numeric and holds its result codecs.
    - The ORM's `fns` types an entry with that member as `NumericOperationEntry<CT, ResultCodecIds, Orderable>['impl']`: the same generic signatures, with `asc()` and `desc()` on the result. Every other entry is typed as before.
    - So the ORM does not use the numeric `impl` unchanged, as the bullet above says, and the result has `asc()` and `desc()` but no comparison or operation methods. If slice 10 adopts the extra type parameter of the model above, it replaces `Result` and `numericResultCodecIds`. If it keeps this route, `method` can be written as the entry's `impl` signatures with a `this` parameter and the same `Result`, which the ORM field sets to its own value type.

13. **The numeric operations are `add`, `subtract`, `multiply` and `divide`, and on SQLite, MySQL and MariaDB also `integerDivide`.** They are expressions, so they are also used in `where` and `orderBy`, where `increment` and `decrement` would read as instructions. The Mongo query builder's expression helpers have the names `add`, `subtract`, `multiply` and `divide` too.
    - The argument is a plain value of the codec's input type or an expression of the same codec as the field. `p.price.multiply(p.qty)` with two different numeric codecs is rejected and written with `fns.raw`. Rejected: an expression of any numeric codec. The declared result codec would be wrong whenever the database widens the result, and accepting more later breaks no code while accepting less does.
    - Division is defined by each target, by the operator's decisions of 2026-11-30. The argument rule above applies to both division operations.

      | Database | `divide` | `integerDivide` |
      |---|---|---|
      | Postgres | `/`. The result has the first argument's codec, so two integers truncate (100 / 3 is 33). | None. |
      | SQLite | The first argument is cast to a real. Accepted on the integer codecs and `sqlite/real@1`; the result is `sqlite/real@1`. | The divisor is cast to an integer. Accepted on the integer codecs; the result has the first argument's codec. |
      | MySQL, MariaDB | `/`. Accepted on the integer codecs, `mysql/decimal@1` and `mysql/double@1`; the result is `mysql/double@1` for a double and `mysql/decimal@1` otherwise. | `DIV`. Accepted on the integer codecs; the result has the first argument's codec. |

    - Accepted consequence: on SQLite, MySQL and MariaDB `divide` on an integer field returns another codec than the field's, so by decision 4 it is a compile error as the value of that field in an update, and `integerDivide` is what compiles there. On Postgres `divide` compiles and truncates. The README documents this.
    - Replaced: `divide` is `/` on every database, typed with the first argument's codec. On MySQL and MariaDB `/` on two integers computes a decimal, which the integer codec refuses to read. The operator chose that `divide` returns the fraction on SQLite as well, and that the integer quotient is a separate operation on the three databases.

14. **The result of a numeric operation is nullable when the field or the argument is nullable**, as `a + b` is `NULL` in SQL when either side is. With decision 4, `views: p.views.add(p.bonus)` with a nullable `bonus` is a compile error on a non-null `views`; it is written with `fns.raw` and `coalesce`. A plain `null` is not accepted as the argument. Rejected: the result takes the field's nullability only, which compiles that call and fails in the database on the first row where `bonus` is `NULL`.
    - Accepted consequence: the nullability of `divide` and `integerDivide` follows the same rule as the other three; their result codec is decision 13's. Division by zero is an error in Postgres. SQLite returns `NULL`. MySQL and MariaDB return `NULL` in a read and raise an error in an update under their default SQL mode. A division of two non-null operands is typed non-null and can be `NULL` there. The README documents this. Rejected: typing every division result as nullable, which rejects `ratio: p.ratio.divide(2)` on a non-null column.

15. **A condition is an expression of the target's boolean codec.** Its type names the codec that has the `boolean` trait in the contract's codec types (`pg/bool@1`, `mysql/boolean@1`, `sqlite/boolean@1`), and its run-time `returnType` names the same codec. Today [`functions.ts`](../../packages/2-sql-family/4-lanes/relational-core/src/functions.ts) declares every condition as `pg/bool@1` on every target, so on MySQL and SQLite a condition never matches a boolean column, and the SQL query builder's `where` and join `on` reject a boolean column there. The change is in the relational core and reaches the SQL query builder and the ORM. Rejected: leaving conditions out of value positions, with `fns.raw` as the way to set a boolean column from a comparison.

16. **The nullability of a condition follows its operands.**
    - A comparison (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `notIn`) is nullable when either side can be `NULL`.
    - `isNull`, `isNotNull`, a comparison with a literal `null` (compiled to `IS NULL`), `exists`, `notExists` and a relation's `some`, `every` and `none` are never nullable.
    - `and`, `or` and `not` are nullable when an operand is.

    With decision 4, `popular: p.views.gt(100)` fits a non-null boolean column and `popular: p.bonus.gt(100)` with a nullable `bonus` is a compile error.

17. **Everything in an ORM callback that produces a condition returns a Boolean field.** A Boolean field is an expression of the contract's boolean codec that has the comparison methods the codec's traits give and the operations registered for the codec. It is the type a Boolean column has in the model accessor (`CodecField`). The operator decided this on 2026-12-10, in the walkthrough of slice 3's pull request. Until then a condition had the expression protocol and no methods of its own.
    - A field comparison, a comparison on an operation result, a predicate operation called on a field and a condition from `fns` return a Boolean field, so `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` compile. A relation's `some`, `every` and `none` return one once slice 8 types them, and the comparisons of `having` once slice 12 does. Until then they return a syntax-tree node (`AnyExpression`).
    - The comparison methods stay built into the ORM client. For the comparison functions of `fns` (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists`), the relational core's signatures take a result type. It defaults to the expression without methods, which the SQL query builder keeps.
    - `where`, `fns.and` and `fns.or` already accept a node and an expression of the boolean codec, so existing `where` callbacks compile.
    - The exported `and`, `or` and `not` ([`filters.ts`](../../packages/3-extensions/sql-orm-client/src/filters.ts)) have no contract and no execution context, so they do not return a Boolean field. With expression operands they return an expression of the operands' codec without methods, as in the last release; with a node operand they return a node. `fns.and` and `fns.or` return a Boolean field. `all()` and a call with no operands keep returning a node; as a value, `all()` is written `true`.
    - A Boolean field has no syntax-tree node methods; `.not()` is written with the exported `not`.
    - A relation condition is usable as a value: `hasPosts: u.posts.some()` compiles to `SET has_posts = EXISTS (…)`. MySQL refuses a subquery on the table being updated; that error comes from the database.
    - Accepted consequence: code that annotates such a result as `AnyExpression`, `AndExpr` or `OrExpr`, or calls a node method on it (`p.views.gt(1).not()`), stops compiling. The change ships with upgrade instructions.
    - Rejected: relation conditions left as nodes, which keeps two kinds of condition and forces `fns.and` with one to be typed nullable. Rejected: the exported helpers left as they are, with a new `fns.not`, which makes the same expression written two ways depending on where it is used.
    - Rejected on 2026-12-10: the comparison methods removed from the ORM client and declared as operations by each target. It needs the `method` signature of decision 12, and a target cannot name the ORM's field type.
    - Chosen on 2026-12-22, after being rejected on 2026-12-11: the exported `and`, `or` and `not` are left returning an expression without methods. Building the result from an operand needed the contract in the operand's type, and no accepted way to put it there was found.

18. **An operation called as a method on a nullable field has a nullable result.** When this was decided, every registered operation declared one return type, not nullable, while the ORM puts the method on nullable fields too. The result of a method call is nullable when the field is nullable or the declared return type is. An operation that declares the type function of decision 12 states its own result, and that takes precedence. Rejected: redeclaring each operation with the type function, which touches the Postgres target, postgis, paradedb and pgvector and leaves an extension that is not updated with the wrong type. Amended after #31557, which gave every operation that is null for a null operand two overloads: on a field that cannot be null, the result is nullable when an argument can be null, as the operation itself then states. Otherwise `p.title.ilike(p.subtitle)` with a nullable `subtitle` would be typed as never null.

### Assumptions

- Each SQL contract has exactly one codec with the `boolean` trait. With two, the type of a condition names both and fits neither column. No target or extension in this repo adds a second one.
- Each SQL adapter renders an expression, including a subquery on another table, on the right-hand side of `SET`.
- Nothing that compiles today stops compiling when operation results gain members.

## Non-goals

- **`upsert`.** In `ON CONFLICT DO UPDATE SET` a field refers to the existing row, and the proposed row has no accessor. A callback for `upsert` needs its own design.
- **The Mongo ORM client.**
- **Writing a variant's fields through `update`.**
- **Reading the parent row inside a nested update callback.**
- **Making `SET` evaluation order the same on every database.**
- **Checking type parameters** (length, precision, vector dimension) of an expression against the column.
- **Text operations** such as concatenation. Numeric operations are the only new operations.
- **Changing the object form's behaviour**, except as decision 10 states for a value with a `buildAst` method. Its types change in one way: in `update`, `updateAll` and `updateAndCount` a scalar field also accepts an expression (decision 1, as amended on 2026-12-03).

## Place in the larger world

- **SQL ORM client** (`packages/3-extensions/sql-orm-client`): the collection's update terminals, the relation mutator, the model accessor and the statement graph. [ADR 164](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md) describes how an update runs on a database without `RETURNING`: keys are read first and rows are read back by key. An existing check in [`update.ts`](../../packages/3-extensions/sql-orm-client/src/statement-graph/update.ts) refuses a key column set by an expression there, with `ORM.CAPABILITY_MISSING`.
- **SQL query builder and relational core** (`packages/2-sql-family/4-lanes`): the `Expression` type, `fns`, and the existing callback form of `table.update(...)`. [ADR 270](../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md) is the source of the `{ fns, indexes }` argument. Decisions 15 and 16 change the type of every condition the query builder's `fns` returns and the type its `where` and join `on` callbacks return.
- **Query operations.** [ADR 203](../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md) and [ADR 206](../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md) define how an operation is authored and dispatched on a codec or a trait. ADR 203 says the ORM returns a comparison-methods object for a non-predicate operation; decision 5 changes that sentence.
- **Framework domain.** `packages/1-framework` does not change. The `numeric` trait already exists there, and the numeric operations are declared and typed by the SQL targets (decision 11).
- **Product direction.** No entry on the [steering list](../../docs/architecture%20docs/ADR-INDEX.md#steering-list) covers this. It belongs to the vision's Querying theme.
- **`projects/port-all-tests`** lists atomic number operations as inexpressible. This project makes them expressible; re-classifying those ports is that project's work.

### Contract impact

`contract.json` does not change and no contract hash moves. The `contract.d.ts` of a SQLite, MySQL or MariaDB contract gains its target's operation types in `QueryOperationTypes`; a Postgres contract's does not change (decision 11).

### Adapter impact

The three SQL adapters render the arithmetic members of `BinaryOp`, each arithmetic node in its own parentheses with an operation or raw SQL operand wrapped, and refuse an operator they have no token for (decision 11). The SQL they render for every other node does not change.

### ADR pointer

The project writes two ADRs at close-out: one for the callback form (decisions 1 to 8 and 10) and one for typed conditions (decisions 15 to 18). It amends ADR 203, ADR 206 and ADR 270 where they describe what an operation on an ORM field returns. The amendment to ADR 206 also records how a target declares a numeric operation (decision 11) and replaces its statement that a method on a column preserves authored generics with the second signature of decision 12.

## Cross-cutting requirements

- No change under `packages/1-framework`, and no branch on the target.
- Every existing call of `update`, `updateAll`, `updateAndCount` and the nested forms compiles and behaves as before.
- A mismatch in a value position is a compile error with a negative type test that fails when the check is removed.
- The callback form is tested against Postgres, MySQL and SQLite, at the top level and nested.
- The ORM client's README describes the callback form, including that assignment order follows the database.
- The change of what a condition is (decision 17) ships with upgrade instructions in the same pull request.
- Typed conditions are type-tested against a Postgres, a MySQL and a SQLite contract, in the SQL query builder and the ORM.

## Transitional-shape constraints

- Each slice leaves `main` with a feature a user can use. The callback form without numeric operations is complete for column copies, existing operations and `fns.raw`.
- Operation results become expressions for `where`, `orderBy` and `update` in the same slice, so the accessor never differs between them.
- The producers of conditions (`fns`, field comparisons and the exported helpers, operations on fields, relation conditions) become typed in separate slices. Between those slices a callback can hold typed conditions and nodes together; `where`, `fns.and` and `fns.or` accept both kinds, so every such state of `main` is usable.
- The callback form does not wait for typed conditions. Without them, a boolean column is set from a plain value, a boolean field or `fns.raw`.

## Project Definition of Done

- [ ] Team-DoD floor items (inherited; see [`drive/calibration/dod.md`](../../drive/calibration/dod.md)).
- [ ] The three calls under "At a glance" run in integration tests on Postgres, MySQL and SQLite and each sends one `UPDATE` for the rows it changes.
- [ ] Type tests reject each row of the rejection table under "At a glance", and a nested callback that sets the parent link column.
- [ ] An update on a variant collection whose value reads a field in the variant's separate table runs on all three databases.
- [ ] On a MySQL and a SQLite contract, the SQL query builder's `where` accepts a boolean column and `fns.and` accepts one as an operand.
- [ ] An update that sets a boolean column from a relation condition (`u.posts.some()`) runs on Postgres, MySQL and SQLite.
- [ ] Upgrade instructions cover the change of what a field comparison, a relation condition and the exported `and`, `or` and `not` return.
- [ ] The `prisma-8` skill's queries reference covers atomic number operations.
- [ ] The ADRs for the callback form and for typed conditions are accepted, and ADR 203, ADR 206 and ADR 270 are amended.

## Open Questions

None. The five questions the first draft listed are settled as decisions 11 to 18.

## References

- Linear Project: not created yet.
- Sibling projects: [`projects/port-all-tests`](../port-all-tests/spec.md), [`projects/nested-mutations`](../nested-mutations).
- ADRs: [164](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), [203](../../docs/architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md), [206](../../docs/architecture%20docs/adrs/ADR%20206%20-%20Operations%20as%20TypeScript%20functions.md), [270](../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md).
- Design-discussion record: the Decisions section above, from the discussion of 2026-11-26.
