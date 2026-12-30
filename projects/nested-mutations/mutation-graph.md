# Mutation graph — design record

Outcome of the design discussion of 2026-10-09. It replaces the executor-based approach the project started with, and it is the reason PR #30634 is not merged. The project spec and plan refer to this file for the design; this file holds the decisions, the reasons, what they assume, and what was rejected.

## The question, as sharpened

The project began by adding operations to the nested-write executor. That produced an executor nobody could read: each operation was written once per relation layout, statements were issued as a side effect of walking the input, and every defect of the week (a lookup that ran before a write it should have seen, a doubled lookup, validation that ran too late) came from the same place: nothing between "what the caller asked for" and "statements already executed" could be inspected.

The question became: what explicit structure sits between the two, for every write the ORM client performs?

## The design in one page

A write call is turned into a **mutation graph**. Nodes are database-level steps. Edges carry everything one node needs from another. A small runner executes the graph.

```ts
type NodeId = number

// An edge turns one row of its source into what its target consumes
abstract class Edge<T> { from: NodeId; abstract output(sourceRow): T }
class FilterData  extends Edge<Expr>    { columns: [source, target][] }  // a condition for that row
class PayloadData extends Edge<Payload> { columns: [source, target][] }  // a record of values for that row

// A node is a frozen class that holds its statement as SQL AST and executes it
abstract class Node<Inputs> {
  abstract execute(inputs: OutputsOf<Inputs>, run): AsyncIterableResult<Row> | Promise<number>
  peephole(graph, id): Node
}
class Find   extends Node<{ filter: FilterData[] }>                         { ast: SelectAst }
class Insert extends Node<{ payload: PayloadData[] }>                       { asts: InsertAst[] }
class Update extends Node<{ filter: FilterData[]; payload: PayloadData[] }> { ast: UpdateAst }
class Delete extends Node<{ filter: FilterData[] }>                         { ast: DeleteAst }
class Assert, CrossJoin, UnionAll, State                                                   // slices 2 and 3

class Graph {
  add<I>(node: Node<I>, inputs: I): NodeId
  replace(id: NodeId, next: Node): void
  result
}
```

Illustrative; names are settled only where a decision below says so.

Example, `post.update({ title, author: connect, comments: [create, deleteAll], tags: connect })`, state nodes left out:

```
n1 Find    post     where id = 1
n2 Find    user     where email = 'a@x'
n3 Assert  ROW_MISSING                         <- n2
n4 Update  post     set title = 'T'            <- FilterData n1 (id->id), PayloadData n2 (id->author_id), After n3
n5 Insert  comment  { body: 'hi' }             <- PayloadData n4 (id->post_id)
n6 Delete  comment  where spam                 <- FilterData n4 (id->post_id)
n7 Find    tag      where name = 'sql'
n8 Assert  ROW_MISSING                         <- n7
n9 Insert  post_tag {} on conflict do nothing  <- PayloadData n4 (id->post_id), PayloadData n7 (id->tag_id), After n8
result: n4
```

## Decisions

Each entry: the decision, why, and what it assumes. An assumption that turns out false is the signal to reopen the entry.

### D1. Nodes are database-level steps, not user operations

`Find`, `Insert`, `Update`, `Delete`, plus `Assert`, `CrossJoin` and `State`. A translation in front turns each user operation on each relation layout into nodes and edges.

- **Why.** A user operation does not map to one statement shape: `connect` is an update of the child on one-to-many, a lookup feeding the parent's write when the parent holds the key, and a lookup plus a junction insert on many-to-many. Putting that table in one translation keeps the runner and the nodes free of relation knowledge. An earlier attempt to make user operations the classes failed for this reason.
- **Assumes.** Every user operation, present and planned, can be expressed as these node kinds.

### D2. Everything that comes from another node is an edge

Three edge classes: `After` (order only), `PayloadData` (copy columns into a write's values), `FilterData` (add `target = value`, or `IN` when the source has many rows). Each data edge carries a list of column pairs, so a composite key is one edge with several pairs.

- **Why.** With links as edges, a node's `where` stays an ordinary list of SQL AST expressions, the form the collection, the compile functions and the adapters already use. No placeholder inside expressions, no rewrite before compiling, no second representation of filters.
- **Assumes.** Scoping conditions can be expressed as column equalities against another node's rows (see D8 for many-to-many).

### D2a. A node holds its statement as SQL AST

`Find` holds a `SelectAst`, `Update` an `UpdateAst`, `Delete` a `DeleteAst`, `Insert` one or more `InsertAst`s. The graph builder creates the AST; the runner applies a node's edges with the AST's own `withWhere`, `withRows` and `withReturning` and builds the plan from the result. A node has no description of its statement besides the AST.

- **Why.** The first build gave nodes their own fields (table identity, raw values, `where`, a copy of the read state) and the runner compiled them to AST with a switch on the node's class: two forms of one statement. The AST classes are already frozen and already have the operations the edges need. Inlining a `Find` into its consumer (D8) becomes a subquery over the `Find`'s AST.
- **Assumes.** Everything the runner needs besides the AST (which model the result's rows are mapped to, the caller's selection and includes) belongs to the graph's result, not to a node. A `Find` with includes holds the single `SelectAst` the read code already builds for a read with includes (base table plus one joined JSON column per include), and the result step decodes it with the read code's own consumer. A write's returning clause cannot join related rows, so a write with includes returns its identity columns and a `Find` node with the includes reads them (D2b).

### D2b. Edges resolve data, nodes execute

An edge class has `output(sourceRow)`, which turns one row of its source into what its target consumes: `FilterData` a condition, `PayloadData` a record of values. A node class is generic over its inputs, a map from slot name to the edge class the slot accepts, and has `execute(inputs, run)`, which applies the inputs to its AST and runs the statement. `graph.add(node, inputs)` takes the node's inputs, typed by the node. The runner is a loop: for each node in position order, call `output` for every row of each input edge's source, call `execute`, keep what it returns.

Rules that make this precise:

- **Slots hold lists.** A node that takes several edges of one kind has one slot with a list (`payload: PayloadData[]`). One named slot per source is the fallback if combining a list inside `execute` gets complicated; it was not chosen because it needs a node class per relation layout.
- **What `execute` receives for an edge:** `null` when the edge is absent; otherwise a list with one `output` per source row, which is empty when the source had no rows. Absent and empty are different values because confusing them would turn `update()` on a missing row into an update of every row.
- **The node decides what an empty source means.** A write or a `Find` returns no rows without running its statement; `Assert` throws. The runner has no skip rule. (Replaces the runner-side rule of D6; the behaviour of D6 is unchanged.)
- **A node combines filters as `AND` across edges and `OR` across the rows of one edge.** Many rows give `id = 5 OR id = 6`, not `IN`, because `output` sees one row. Many-to-many scoping does not go through this; D8 turns it into `IN (SELECT ...)`.
- **There are no order-only edges** (D3). An edge is always a data edge and is always an input of its target.
- **Rows or count is decided by the node's AST.** A statement that returns columns is run as a row stream, one that returns nothing as an affected-row count; `execute` returns what the runtime gave it, and the runner collects a stream only when another node reads from the node. No second class per write and no parameter.
- **Every statement of a call is a node.** Nothing outside the graph talks to the database. The only thing done outside the nodes is shaping the result node's storage rows into the caller's rows: map columns to model fields, decode the include columns that are there, drop columns returned only for an edge. That step issues no statement. Every node, the result node included, returns storage rows, so any node can be read from.
- **A write with includes is followed by a `Find` node** that reads the written rows' identity columns through a `FilterData` edge and holds the select with includes; that `Find` is the result. The first build loaded those rows from inside the shaping step, as main does, which put a statement outside the graph and needed every node to say whether its rows were read or written.
- **An edge is given what it needs to build a parameter for its target column** (the codec) when the builder creates it, because `output` only receives a row.

- **Why.** In the first build the runner branched on edge classes to build conditions and on node classes to compile statements, so every new node or edge kind meant a change to the runner. With this split a new kind is a class, a wrong combination (a `PayloadData` into a `Delete`) does not compile, and an edge or a node can be tested alone.
- **Assumes.** Typing is checked at `graph.add`; inside the graph nodes are stored with the widest input type. How a peephole reads and rewrites typed inputs is decided with the first rule that needs it (D8, slice 4).

### D3. Nodes run in the order they were added

A data edge can only point backwards: a node reads only from nodes already in the graph. The runner executes nodes in position order. There is no order-only edge.

- **Why.** Every data dependency already forces its source to be added first, and every other order requirement in this project is "as the caller wrote it", which the translation satisfies by walking the caller's input in order and appending. An `After` edge was built first and nothing in the runner read it: position order was already dependency order. The fixed phases of the old executor are a consequence of data edges here, and the defect of the first build, lookups hoisted in front of a write they should have seen, cannot be produced by appending in order.
- **Assumes.** Nothing moves a node after it is added. Order edges become necessary, and are the way to state the constraints, as soon as one of these exists: a step that reorders nodes or hoists lookups; running independent nodes concurrently or batching them into one round trip; a rule that inserts a node in front of existing ones. Until then an order requirement that is not a data dependency is visible only as the order of nodes in a test's printed graph.

### D4. Table state is nodes and edges the graph creates

> As built in slice `write-builders`: state edges are inputs the caller of `add` passes in `inputs.state`, built with `graph.stateEdgesFor(node)` from the current `State` of each table the node reads. The graph no longer adds state inputs by itself; it still adds the `State` nodes a write produces and the write's edges into them. Rules read order only from state edges.

Every version of a table is a `State` node. The graph creates them; the builder never does. When a node is added, the graph:
- adds an edge from the current `State` of every table its statement reads (every table in its AST) to the node;
- if the node writes, adds a new `State` for its target and for every table a foreign-key action can change from there (`changedBy`, derived once from the contract: tables whose foreign keys point at a changed table with `CASCADE`, `SET NULL` or `SET DEFAULT`, followed transitively over the contract's tables), each with an edge from the write.

State edges are ordinary edges in an input slot of the node, resolved by the runner like any other; a `State` has no statement and produces no rows, and a node that has no use for its state inputs ignores them. Two nodes read the same state of a table when their state edges for it come from the same `State`: a lookup on each side and one comparison, no traversal.

> Revised 2026-12-27 and 2026-12-30: when an insert or an update is the first node of a graph, the graph leaves its `State` nodes out until something needs them. Take a plain `create()`. It is one `INSERT`, so nothing has to be put in order, and the runner sends it although nobody has added a `State` node. A create with nested rows begins in the same way. When its second node is added, the graph adds the `State` nodes of the first `INSERT`, with the ids and edges that they would have had.
>
> The builders call `addPlainInsert` and `addUpdate`, which decide this. Deletes and upserts are still added with `add` and have their `State` nodes from the start. They could be treated in the same way, but that has not been done.
>
> **When the graph adds them after all:** when another node is added, when somebody calls `nodes`, `entries`, `inputsOf`, `readersOf`, `stateEdgesFor` or `writesAnyTable`, or when somebody asks `isLastToChange` about another table than the one the write names as its target. `writes-without-states.test.ts` lists the calls that run without them.
>
> **What the runner does:** it calls `entriesWithoutAddingStates`. When `State` nodes were left out, this gives the write as the only entry, with `statesLeftOut` set. In `runNodesInOrder`, the runner still waits once for each node that was left out. Without these waits, the write would overtake calls that started before it, for example in one `Promise.all`.
>
> **What this changes for such a write:**
>
> - In D4 (table states are nodes), the graph no longer adds the `State` nodes when it adds the write, and the caller of `addPlainInsert` or `addUpdate` passes no state edges.
> - In D7 (rules run when a node is added), the graph no longer runs the rules when it adds the write. Today's rules look at the edges from other nodes, and a first node has none. A later rule that changes a write without looking at other nodes has to be called in `addPlainInsert` and `addUpdate`, too.
> - In D10a (what the graph holds), the runner no longer uses `entries()`.
> - In D10b (what a replacement takes over), edges can be added to a node that is already in the graph: those from its `State` nodes.
>
> **Why.** Most writes are one statement. In a small shop app, a request that creates a record takes 4.4% less CPU time than when the `State` nodes are added, and a request that updates one by its id 5.4% less. These are shares of the whole request. Measured against the time of the ORM and the runtime only, the same saving is 14 to 27% for a create and 18 to 24% for an update.

- **Why.** An optimisation such as merging two identical lookups needs to know, without walking the nodes between them, that no write to the looked-up tables happened in between. Edges are the one way the graph states a dependency; a version number per table, kept in the graph or stamped on nodes, would be a second one. Making state edges ordinary inputs instead of a special kind of edge keeps one resolution path in the runner. The first version of this decision had the builder create state nodes and covered only the junction table (D5); `changedBy` covers every table a write can change through foreign keys.
- **Assumes.** State edges always point from an earlier position to a later one, so nodes still run in the order they were added (D3). Triggers are invisible. A write does not yet depend on the reads of the state it replaces: no rule reorders nodes; that edge is added with the first one that does.

### D6. An empty source skips its consumers; `Assert` is the only way empty becomes an error

A node whose data-edge source produced no row is skipped and is empty itself. An `Assert` node attached to a result throws a named error when that result is empty.

- **Why.** One rule covers `update()` finding no row (everything is skipped, the result is `null`), `connect` finding no target (`Assert` raises `ORM.RELATION_ROW_MISSING`), and the planned nested upsert (an `Assert` on an `Insert`). No conditional nodes.
- **Assumes.** No operation needs "do A if the row exists, otherwise B" as two different statement shapes. A to-one nested upsert is the case to check against this when it is designed.

### D7. Optimisation is by peephole, at construction

> As built in slice `write-builders`: rules are functions the graph runs in `add(node, inputs)`, on a contract with capability `returning` only, before the node is in the graph. A rule returns nothing, an existing id (the node is not added), or a replacement node with its inputs and the node it stands for; the graph runs the rules again on each replacement, from the first, until none replaces it, adds the last one, and a replacement takes over the result of the nodes it stands for, which are removed, and a node a rule replaces must have no readers; the graph refuses the id of a removed node; builders set the result before adding a node a rule could replace it with (decided 2026-11-12, replacing id forwarding from 2026-11-10) (D10b; rules re-run decided 2026-11-12, replacing "the graph adds the replacement without running the rules again"). Each replacement either removes a key edge (fold) or gives a `Delete` without `RETURNING` its `RETURNING` (delete), and neither applies twice to the same node, so the loop ends; the read-back rule returns an existing id and never a replacement. Three rules exist. **Fold:** an `Update` or `Delete` whose only `FilterData` edge reads key columns from a condition-only `Find` (an order is allowed) and no filter or requires inputs (decided 2026-11-12, from review), of the same table, in the same `State`, whose condition is the same AST object as the write's, is replaced by the write without that edge. **Delete:** a `Delete` that returns no columns yet and has no filter input, with the same condition object as a condition-only `Find` (with no filter or requires inputs) among the readers of the `State` it reads (`deleteAll()`, after the fold rule dropped its key edge, or on a table with no key), where the `Find` reads one table without includes, has no reader yet and reads the same `State`, is replaced by the `Delete` returning the `Find`'s columns, standing for the `Find`. A `Delete` with a key edge is not rewritten: `delete()` keeps its `Find … LIMIT 1` as the result when the condition of the collection does not pin one row by a unique key or the collection has an offset or a cursor. When the condition pins one row by its primary key or a unique constraint and the collection has no offset and no cursor, `updateFirstGraph` and `deleteFirstGraph` build the `Find` without `LIMIT` and order and give the write the `Find`'s condition object; the fold rule drops the key edge of the `Update`, which is alone once the unread `Find` is removed unless a nested write reads it, and without includes it drops the key edge of the `Delete`, which the delete rule then makes return the `Find`'s columns in its place. With includes, `delete()` keeps the `Find` without `LIMIT` as the result and a `Delete` with the same condition and the key edge (decided 2026-11-13, slice `unique-key-writes`). **Read-back:** a `Find` or `FindByKeys` whose only data input reads key columns from a write of the same table, without includes or a condition of its own, whose state edge comes from the `State` the write produced, is not added; the write returns its columns and `add` returns the write's id.

Each node class may override `peephole()`, which looks at the node and its inputs and returns the node or a replacement. `Graph.add` calls it. There are no passes and no worklist.

- **Why.** A local rule owned by a node class is small and testable with a three-node graph, and rules that run as nodes are added have no order to choose. A worklist is added only when a rule can become applicable because of a later change (merging duplicate lookups would be one).
- **Assumes.** The rules needed are local. The first is inlining (D8). Removing an `Update` that sets nothing was the first rule built and was withdrawn (D7a).

### D7a. A write with nothing to set is a `Find`, and unread nodes are removed after building

> As built in slice `write-builders`: the runner removes every `Find` and `FindByKeys` that is not the result and has no reader, and repeats until none is left, before it runs anything.

An `Update` node always has something to set. When the caller's data sets nothing, the builder adds a `Find` on the same rows in its place: children can read from it, and it can be the result. So `update({})`, `updateAll({})` and `update({ relation: ... })` return the rows they match, as the same call with data would. `updateAndCount({})` resolves `0`: it reports affected rows, and none is affected, so its graph has no node and runs nothing. After the graph is built, one step removes every `Find` that no data edge reads and that is not the result, going from the last position to the first.

- **Why.** The first build constructed an `Update` with an empty `set` and removed it with a peephole. That made a statement that is not valid depend on an optimisation for its removal, and it removed the node nested children need to read the parent's key from. Which rows a call matches does not depend on whether it sets anything, so what it returns should not either.
- **Assumes.** This changes results on main, where `update({})` resolves `null` and `updateAll({})` yields no rows. `updateAndCount({})` resolves `0` on main and here. Removing unread nodes is a pass, the one exception to D7: a node's readers are added after it, so it cannot be done when the node is added.

### D8. Many-to-many scoping is a junction read plus a peephole

The translation emits a `Find` on the junction for this parent, with an `FilterData` edge from it to the write on the target. A peephole on the consumer inlines a `Find` that has no other user as `column IN (SELECT ...)`, and that `Find` is removed.

- **Why.** The base graph needs only plain edges, and the junction knowledge stays in the translation. Measured on 200,000 tags and 2,000 posts with 20 tags each: the `IN (SELECT ...)` form took 0.2 ms on Postgres and 0.06 ms on SQLite; the correlated `EXISTS` form the old executor used took 0.2-0.5 ms on Postgres and 9.5-25.8 ms on SQLite, because SQLite scans the whole target table.
- **Assumes.** This peephole is required, not optional: without it the `IN` list is as long as the relation and exceeds bound-value limits. The SQL AST can express `IN` over a subquery for one column today (`BinaryExpr.in` with `SubqueryExpr`); the row-value form for composite keys is unverified.

> As built in slice `filtered-many-writes` (decided 2026-11-12): there is no junction `Find` and no inlining peephole. The translation builds the write on the target with `target.key IN (SELECT j.target_fk FROM junction j)` in its condition, and the `FilterData` edge from the parent targets `j.parent_fk`. A `FilterData` edge's condition goes into the `SELECT` whose `FROM` alias is the alias of the edge's target column, so the parent's key lands inside the subquery. The statement form and the reason above stand; the rules still run only with `returning`. A later slice that needs the junction rows as a node adds a junction `Find` then. An edge whose alias neither the statement nor a subquery in its `WHERE` reads is an internal error. A composite target key is a row value: `BinaryExpr.in` with a `ListExpression` of the key columns on the left and the junction `SubqueryExpr` on the right; the AST already expressed it, and the Postgres, SQLite and MySQL renderers, which accepted only one-column subqueries, now accept a subquery with as many columns as the row value (decided 2026-11-12).

> Revised 2026-11-13: the parent's key reaches the subquery through its own edge, `JunctionFilterData`, in a `link` slot that `Update` and `Delete` have beside `filter`. The edge holds the parent-to-junction mapping, the junction table and the junction-to-target mapping, and outputs for each parent row the whole condition `target.key IN (SELECT j.target_fk FROM junction j WHERE j.parent_fk = $1)`; the node `OR`s the rows of one edge and `AND`s every edge onto its `WHERE`, as for `FilterData`. The write's own condition no longer holds the subquery, and the routing of a `FilterData` condition by alias into a subquery is removed. A node's `State` edges cover the junction tables of its link edges, so the write still runs after an earlier write to the junction in the same call. Several parent rows give an `OR` of subqueries; no path builds that today, since the parent of a filtered write is the first-row `Find` of `update()`. Rejected: a junction `Find` plus a rule that combines its edges, because the combined write still needs the parent's key at run time, so the rule would have to produce this edge anyway. `FilterData` keeps `KeyMatch.key` meaning a key of the rows the statement writes.

### D9. Adding a data edge makes its source return the columns the edge reads

When `graph.add` attaches a data edge, the graph replaces the source node in its slot with one whose AST also returns the edge's source columns. The builder sets the caller's selection on the result node the same way. A node has a method for "this node, also returning these columns" so the graph does not need to know its AST class.

- **Why.** `execute` then needs no list of columns passed in and edges need no second method; the AST alone says what a node returns and whether it is the count form. This reverses the first version of this decision, which derived the columns at run time from the outgoing edges: with nodes holding AST and `replace` being a write to one slot, updating the source is the simpler mechanism.
- **Assumes.** If a peephole removes an edge, the source keeps returning a column nobody reads. That is accepted. Columns returned only for an edge are removed from the caller's row by the result step.

### D10. Nodes are frozen

A peephole returns a new node and the graph rewires edges to it.

- **Why.** It is the repo's convention for IR class hierarchies, a rule cannot change a node it does not own, and the only cost is one `replace` function the graph needs anyway.

### D10a. The graph is a bidirectional adjacency list with stable positions

> As built in slice `write-builders`: `add(node, inputs)` adds a node with every edge it reads. `entries()` gives each position with its node and its inputs as they are; the runner and the removal step use it.

> As built in slice `graph-core`: nodes in slots, each node's input edges by slot, and for each node the list of its readers (the reader's position and the edge). An edge holds `from` and its column pairs; the reader's position is in the list, not on the edge. `replace` and `remove` exist. The graph holds nothing about a collection: its result is only which node it is, and the run functions take the runtime, the context, the annotations and the description of the caller's rows as arguments.

Nodes sit in numbered slots; a node is referred to by its position, which `add` returns. An edge is one object holding `from` and `to` as positions and is listed at both of its nodes (edges in, edges out). Replacing a node writes its slot and touches no edge. A removed node leaves its slot empty; other positions do not change. Position order is dependency order.

- **Why.** The operations are: append a node with its inputs, look up the edges into and out of a node, replace a node, remove a node, make a node's users read from another node. Edges that hold node objects had to be rebuilt on every replacement, and a single edge array made every lookup a scan. This is the form of Boost's `adjacency_list` with `bidirectionalS` and petgraph's `StableGraph`: parallel edges, data on edges, both directions by lookup, removal that does not invalidate other positions.
- **Assumes.** Nodes stay frozen and edges stay separate objects (D2, D10). The form compilers use, where each node holds mutable arrays of its inputs and users (Simple, LLVM), fits peephole rules slightly better and is the one to revisit if those two decisions change.

### D10b. A replacement takes over the nodes it stands for

When `add` ends with a replacement, it takes over the result of the nodes it stands for, which are removed, and a node a rule replaces must have no readers; the graph refuses the id of a removed node; builders set the result before adding a node a rule could replace it with (decided 2026-11-12, replacing id forwarding from 2026-11-10). Every id the graph is given (edge sources in `add`, `setResult`, `readersOf`, `inputsOf`, `nodeAt`, `columnsReadFrom`, `replace`) must name a node in the graph, or the graph throws an internal error. Edges are added only with the node that reads them, through `add`.

- **Why.** The delete rule makes a `Delete` stand for the `Find` before it, which the builder already set as the result. With forwarding, a removed or kept `Find` could still be reached through its id; moving the result and removing the `Find` leaves one node per id.
- **Assumes.** A replaced node has no reader: the delete rule only replaces a `Find` nothing reads, and the graph treats a reader as an internal error rather than moving it. Builders hold no id of a node a later `add` could replace, other than the result they set before it.

### D18. Every write builder adds its own read-back; `returns` is what the caller asked for

One builder per kind of statement for a model: insert, update and delete rows, and find rows. A builder takes `returns: 'rows' | 'count'`. A rows builder adds the read-back of the rows it writes: an insert is followed by a `FindByKeys` of its keys read from the `Insert`; an update keeps the caller's condition, is filtered by key by a `Find` of the rows it changes, and is followed by a `Find` that reads the keys from the `Update`; a delete is preceded by a `Find` that the result and later nodes read, and is filtered by key by it (`deleteAll()` also keeps the caller's condition). A count builder adds only the write. Nodes that read the write, such as nested child operations, read from the write itself and are added before the read-back, so the read-back and its includes see what they wrote. Builders do not read the `returning` capability: with it, the rules merge the read-back and the `Find` into the write, as on main; without it, the graph runs as built. A table with no primary key or unique constraint gets no read-back. The read-back has no order. Writes through a polymorphic base model with a variant in its own table read back with the variant joins.

> As built (decided 2026-11-24): on a contract with `returning`, a `delete()` or `deleteAll()` whose `Find` the delete rule did not replace, on a table with a row identity, has an in-memory `DeletedRows` node as its result instead of the read. The builder makes the `Delete` return the identity columns and the columns of the model's own table that the `Find` reads; `DeletedRows` keeps the read rows whose identity the `Delete` returned, with the values the `Delete` returned, so the call returns only the rows it removed. `deleteAllGraph` and `deleteFirstGraph` read the capability for this, because a rule can only replace the node being added and cannot add a result node, and because without `RETURNING` a `Delete` reports only a count, so there is nothing to match the read rows against. This replaces, for those deletes, "the result" being the `Find` in this section and in D7.

> Revised 2026-12-25 and 2026-12-26: with `returning`, a builder leaves out a step that a rule is certain to fold, and reads the capability to decide so. This replaces "Builders do not read the `returning` capability" above, and in D7 what is said of the steps listed here:
>
> - the read-back of a write that reports the rows itself;
> - the lookup before `updateAll()`;
> - the lookup before an `updateFirst()` whose condition names one row by a unique key, when nothing else reads the row it finds. It is still built, and folded, with a `limit()`, and on a variant in the base table when another variant has a table of its own;
> - the lookup before a `deleteAll()`, and before a `deleteFirst()` whose condition names one row by a unique key, when the rows load no includes and no table of a variant. With a `limit()`, the one of `deleteFirst()` is still built, and the rules fold it.
>
> With `distinct`, `distinctOn`, an offset or a cursor, the lookup of `updateFirst()` and `deleteFirst()` is still built and sent.
>
> An earlier version of the reason below said that the rules make the same graph cost what main costs. That was measured and is wrong: building those steps only to fold them, together with some work that was done twice, was a quarter of our own time in a `create()` and more than a third in an `updateFirst()` by key. What holds is the outcome: a write sends the same statements, and gives the same rows and errors, as when every step is built and folded. The decisions are in `skipped-steps.ts`. The decision about the read-back has two checks. The first, that the read is by a unique key of the table written, is one function that the read-back rule uses, too. The second, whether a later step wrote to the table, is made separately: the rule looks at the state edge of the read, and the builder, which has no read yet, asks `Graph.isLastToChange`. The decisions about lookups share no code with their rules. A rule looks at the statement of the lookup, and that statement is what is no longer built. So `skipped-steps-cases.ts` in the tests compares both ways over cases generated from every part of a collection's state. That test sees only a difference between the two ways of planning, not a fault in code that both use: `read-back-rule.test.ts` covers when a write can report its rows, and `run-graph.test.ts` which columns the write returns and which of them the caller sees. The fold and delete rules still decide for every other update and delete. No builder adds a read-back that the read-back rule would fold any more; the rule stays as the statement of when a write can report its rows, and the test plans with it. Without `returning`, nothing is left out.
>
> A delete takes the place of its lookup, so it returns the lookup's columns. `columnsReturnedByDelete` takes them from the code that writes the lookup's `SELECT`, which also says whether it would join a variant's table, and the list of clauses that keep a lookup is the one the fold and delete rules use. Three checks are the decision's own: that the contract requires `db.returning`, that the rows load no includes, and that a `deleteFirst()` names its row by a unique key.

- **Why.** One path per write for every database removes the branches on `RETURNING` from each builder, and where `RETURNING` exists the rules and `skipped-steps.ts` reduce the write to the statements main sends.
- **Assumes.** The rules' patterns stay local: each one sees a node with its inputs and the state edges the caller passed.

### D19. Writes without `RETURNING` give the columns read from them from their own values, and nodes check before anything runs

On a contract without `returning`, an `Insert` that something reads runs without `RETURNING` and gives the columns read from it from the values of its rows, the values its `PayloadData` edges give, and, for a one-row insert, the auto-increment key decoded from the reported insert id. An `Update` gives the keys of the rows its `FilterData` edges gave it with the values it sets. A node nobody reads returns its count. Before the first node runs, after the removal step, the runner calls each node's `checkIfCanRun`: an insert refuses when its rows cannot give the columns read from it (the errors `writtenKeys` gave on main), when it skips conflicts, or when an upsert updates or leaves out a conflict column; an update refuses when it sets a column read from it by an expression; either refuses on a table with no row identity. `Run` carries the execution context.

- **Why.** The read-back finds the written rows by key on every database, and the keys come from the write itself, so the refusals that depended on the capability move from the builders into the nodes that need the keys.
- **Assumes.** A write that gives keys from its own values reads them from parameters in its AST; a column set by an expression or filled by a database default other than auto-increment cannot be given.

### D11. The caller's `select` is returned by the write; `include` is loaded afterwards by the existing read code

- **Why.** Returning the selection from the write costs no extra statement, which is what plain writes do today and nested writes do not (they reload the row). Putting includes in the graph would mean building the read half of a planner, which is out of scope.

### D12. Annotations are an argument to the runner

The caller's annotation map is merged onto every statement of the call.

- **Why.** The map describes the call, not a statement. Today statements issued for nested operations carry no annotations; with this they do.

### D13. A `CrossJoin` node, and variant writes go through the graph

A variant stored in its own table is an `Insert` into the base table, an `Insert` into the variant table with a data edge for the key, and a `CrossJoin` of the two rows as the result. A variant stored in the base table is one `Insert` with a literal discriminator.

- **Why.** Variant handling then applies whether or not the call has relation callbacks. On main it exists only in the plain create path, and the nested executor has no variant handling at all.
- **Assumes.** Main's tests pin base-then-variant order and that the returned row comes from the variant insert; the merge must reproduce both.

### D14. Scope: every write method of the collection

`create`, `createAll`, `createAndCount`, `update`, `updateAll`, `updateAndCount`, `delete`, `deleteAll`, `deleteAndCount`, `upsert`. Reads are not included.

- **Why.** On main, `create()` and `update()` branch on "does the input contain a relation callback", and the two branches differ: annotations, variant handling and the returned selection exist in one and not the other. Plain `create()` and `update()` call the bulk functions with one row, so moving only the single-row methods would leave two implementations of the same write. One path removes the branch and the duplication.

### D15. Intermediate nodes are collected; only the result node may stream

A node another node reads from is collected into an array first. The result node is handed to the existing function that turns a compiled write into a stream and applies selection and includes. An `PayloadData` edge requires a one-row source, checked when the graph is built.

- **Why.** The bulk methods return streams today. Making every node a stream brings buffering rules that exist mostly for reads.

### D16. More than one statement means a transaction

The runner opens a transaction when the graph will execute more than one statement, and runs a single statement directly. A transaction supplied by the caller is used as is.

- **Why.** It reproduces what each path on main does today from one rule, and it does not hold a connection open around a single streamed statement.

### D17. Delivery: restructure first, then features

Stage 1 builds the graph for what main does today. The bar is that every integration test on main passes unedited on Postgres and SQLite; SQL statements may change freely, and statement-level unit tests are rewritten. Stage 2 adds the project's features one at a time as translation entries.

- **Why.** PR #30634 mixed new behaviour, fixes and restructuring in one executor and could not be read. The structure has to be reviewable separately from the behaviour.

## Smaller points settled without discussion

- The name is "mutation graph", with nodes and edges. "Plan" already means a compiled statement in this package.
- The graph names its result node and whether the caller gets rows, the first row, or a count.
- Input that can be rejected from the input and the contract alone is rejected while the graph is built, before any statement runs.
- `upsert` is an `Insert` node with a conflict clause.

## Rejected alternatives

| Alternative | Why rejected |
| --- | --- |
| An order-only edge (`After`) and `graph.after` | Built, then removed: the runner never read it, because nodes run in the order they were added |
| The runner decides that a node with an empty source is skipped, or the edge returns a "skip" value | The node decides; `Assert` needs the opposite of every other node, and that belongs in its own `execute` |
| `output` called once with all source rows | "No rows" then needs a special expression for filters and has no value at all for payloads |
| Two classes per write, or a rows/count parameter | The AST's returning already says it; a parameter can disagree with it |
| A `Return` node that shapes the caller's rows | Its output is not storage rows, and a one-node graph would become two |
| Deriving returned columns at run time from outgoing edges | A second method on every edge and an extra argument to `execute` |
| Graph as an edge list, or edges that hold node objects | Lookups scan the graph; every replacement rebuilds the node's edges |
| Adjacency list with input edges only | "Who reads from this node" is a scan, and rules that redirect a node's users need it |
| Use-def and def-use arrays on the nodes (Simple, LLVM) | Nodes are mutated on every change and an edge has nowhere to carry its kind and column pairs |
| Adjacency matrix, compressed sparse row, adjacency map | For dense graphs; for graphs that do not change; no parallel edges without a further level |
| Keep the executor and make it more regular (one object per relation layout, one class per user operation) | Tried in PR #30634 and abandoned: `create` does not fit an attach/detach interface, and statements still run as a side effect with nothing to inspect |
| Classes for user operations (`Connect`, `Disconnect`, ...) in the list | Each would branch on relation layout when run; the per-layout knowledge belongs in one translation |
| Links as references embedded in a node's values and `where`, filled in before compiling | Needs a placeholder inside expression trees and a rewrite step; edges avoid both |
| Separate payload and filter link types | One edge hierarchy with a class per use is enough; the position says what the data does |
| Order from the order the caller wrote things in, with an exception for what the parent's write needs | Two mechanisms for order; edges alone decide it |
| An order-only edge between consecutive operations of one array | Table state already orders most pairs; D5 covers the remaining many-to-many pairs without a per-array rule |
| A write advancing the state of every table that references its table | Spreads through the schema, needs cycle handling, and depends on foreign keys the contract does not always have |
| Table state as bookkeeping in the builder | Peephole rules could not ask whether two nodes see the same version of a table |
| Per-table version numbers in the graph, or stamped on nodes | A second way of stating a dependency beside edges |
| State edges as a special kind of edge that nodes never receive | An exception in the runner's resolution for no gain; a node that does not use them ignores them |
| D5: only a write to a many-to-many target advances the junction's state | Replaced by `changedBy`, which covers every table a foreign-key action can change |
| A junction-aware edge lowered to `EXISTS` | A special edge where a peephole belongs; and `EXISTS` is slow on SQLite |
| Optimisation passes run in a chosen order | Order between passes has to be found by trial; peepholes at construction have none |
| A worklist run after the graph is built | Not needed for the rules we have; added only when a rule requires it |
| Storing returned columns on the node and updating them when an edge is added | Repeats what the edges say and becomes wrong when an edge is removed |
| Mutable nodes | Would save one `replace` function and lose value comparison and safety |
| A required/optional flag on `Find` | `Assert` as a node works for any result, not only lookups |
| Conditional nodes | Skip-on-empty plus `Assert` covers every case we have |
| Scope limited to nested writes, or to single-row `create()` and `update()` | Leaves the branch between nested and plain paths, or two implementations of each write |
| The whole planner from `projects/ssa-planner` on the `worktree-ssa-planner` branch of the archived `prisma/prisma-next`, reads included | Out of proportion for this project; five of its decisions are taken (edges that copy columns, order from dependencies, table state, expansion of nested operations into reads and writes, printable graphs) and its read side, passes and streaming model are not |

## Sources consulted

- `projects/ssa-planner` (spec, data structures, plan) on branch `worktree-ssa-planner` of `prisma/prisma-next`: a design, not implemented.
- `SeaOfNodes/Simple`, chapters 2 and 9: peepholes at node construction; the worklist to a fixed point.
- `projects/psl-relation-syntax` on branch `tml-2943-s4-implicit-mn-synthesis` of `prisma/prisma-next`: implicit many-to-many with a model-less junction, designed and partly built, never merged. The graph therefore works from a relation's `through` and never assumes a junction model.

## Questions raised and decided

The rest of the decisions from the same round (ports PR, capability check, empty link columns, non-callback relation value, matrix fixtures) are in the project spec.

1. **Row-value `IN` for composite keys.** Decided: a `ListExpression` of the key columns `IN` a `SubqueryExpr`, which the AST already expressed; the Postgres, SQLite and MySQL renderers accept a subquery with as many columns as the row value (as built in slice `filtered-many-writes`, 2026-11-12, replacing the plan to add a form to the AST). Rejected: `EXISTS` for composite keys only (two statement forms, and the slow one on SQLite); refusing those relations.
2. **Junction `connect` in stage 1.** Decided: slice `graph-nested` takes the already-decided behaviour: a conflict clause where the junction has a key over exactly its link columns, a plain insert otherwise, no duplicate check, no wrapped error; `ORM.RELATION_LINK_DUPLICATE` is removed. It is the one deliberate behaviour change in stage 1. No test on main asserts either of main's errors. Rejected: reproducing main's duplicate check and wrapped error in stage 1, which needs a comparison of two lookups' rows and a per-node error mapping that nothing else uses and that the next slice would remove.
3. **Rejection timing in stage 1.** Decided: the graph rejects invalid nested input while it is built, before any statement, including when the filter matches no row, where main resolves `null`. This matches Prisma 7 and is the second deliberate behaviour change in stage 1. An integration test on main that asserts the `null` result, if one exists, is edited in slice `graph-nested`; that has not been checked yet. Rejected: postponing validation until the parent lookup has returned a row, which carries unvalidated input into the runner.
4. **`createAll` batching.** Decided: an `Insert` node holds one or many rows. Without the `defaultInInsert` capability, the rows that set different columns go into one `Insert` of several statements, run in order: their rows are given in order with `RETURNING`, and their counts summed without it (decided 2026-11-11, `InsertChunked` merged into `Insert`). The translation decides the batching: rows that can go into one statement become one node; rows that cannot (own-table variants, a row with nested operations of its own) become several nodes. The node never splits itself into statements, and no peephole merges inserts. How the rows of several `Insert` nodes are combined into the call's result, in input order, is settled in the design of slice `graph-creates`.
5. **Annotations.** Decided: the runner takes the caller's annotations and puts them on every statement the call executes, including lookups, child writes and junction inserts. A middleware sees the annotation once per statement. Rejected: annotating only the result node's statement.
