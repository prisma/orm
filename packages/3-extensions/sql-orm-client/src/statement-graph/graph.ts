import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ProjectionItem, TableSource } from '@internal/sql-relational-core/ast';
import { collectTableSources } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import type { TableStorageCoordinate } from '../table-scope';
import { changedBy, storageOf, tableKey, type WriteKind } from './changed-by';
import { type ColumnMapping, DataEdge, type Edge, type NodeId } from './edge';
import type { FilterData } from './filter-data';
import { Find } from './find';
import { FindByKeys } from './find-by-keys';
import type { Insert } from './insert';
import type { JunctionFilterData } from './junction-filter-data';
import type { InputEdges, Node, Slot, Slots, StatementAst } from './node';
import type { PayloadData } from './payload-data';
import type { Requires } from './requires';
import { type Replacement, type Rule, rulesFor } from './rules';
import { State, StateEdge } from './state';
import { StatementNode } from './statement-node';
import type { Update } from './update';

export interface Reader {
  readonly reader: NodeId;
  readonly edge: Edge<unknown>;
}

export interface Entry {
  readonly id: NodeId;
  readonly node: Node;
  readonly inputs: Slots;
  /** Whether the node is a write whose `State` nodes the graph has left out. */
  readonly statesLeftOut: boolean;
}

/** The insert or update that is the first node of a graph, while its `State` nodes are left out. */
interface WriteWithoutStates {
  readonly id: NodeId;
  /** The graph keeps a position free before the write for the `State` node of each of these tables. */
  readonly tablesRead: readonly TableStorageCoordinate[];
}

/** The edges that an insert or an update can have, apart from those to `State` nodes. */
export type InsertOrUpdateInputs = InputEdges<{
  payload: PayloadData[];
  filter: FilterData[];
  link: JunctionFilterData[];
  requires: Requires[];
}>;

/**
 * The nodes of one call of the ORM, and the edges between them. An edge says what a node needs from another one. The nodes run in the order in which they were added.
 *
 * Each version of a table is a `State` node. A statement has an edge from the version of every table it reads, and it reads every table in it, also the one it writes to. A write has an edge to each new version that it makes. By these edges a rule sees whether a write came in between two reads.
 *
 * Most writes are a single statement, for which nobody asks that. When the first node is an insert or an update, the graph therefore leaves its `State` nodes out. It adds them, in the positions kept free for them, as soon as another node is added or a method needs the edges.
 */
export class Graph {
  readonly #contract: Contract<SqlStorage>;
  readonly #rules: readonly Rule[];
  #nodes: (Node | undefined)[] = [];
  #inputs: Record<string, Slot>[] = [];
  #readers: Reader[][] = [];
  #states = new Map<string, NodeId>();
  #result: NodeId | undefined = undefined;
  #writeWithoutStates: WriteWithoutStates | undefined = undefined;

  constructor(contract: Contract<SqlStorage>) {
    this.#contract = contract;
    this.#rules = rulesFor(contract);
  }

  get result(): NodeId | undefined {
    return this.#result;
  }

  get writesAnyTable(): boolean {
    return this.nodes().some(
      ([, node]) =>
        node instanceof StatementNode && this.#tablesWrittenBy(node.statements).length > 0,
    );
  }

  setResult(node: NodeId): void {
    this.#result = this.#present(node);
  }

  /**
   * Adds an insert or an update. When it is the first node, its `State` nodes are left out for now. Otherwise it gets an edge from the current `State` of each table it reads.
   *
   * No rule runs for a first node: the rules look at the edges from other nodes, and it has none. A delete and an upsert are added with `add`, also when they come first.
   */
  addInsertOrUpdate(node: Insert | Update, inputs: InsertOrUpdateInputs): NodeId {
    if (this.#nodes.length === 0 && edgesIn(inputs).length === 0) {
      return this.#addWithoutStates(node);
    }
    return this.add<Slots>(node, { ...inputs, state: this.stateEdgesFor(node, inputs.link) });
  }

  #addWithoutStates(node: Insert | Update): NodeId {
    const tablesRead = tablesReadBy(node.statements);
    for (const _table of tablesRead) this.#reservePosition();
    const id = this.#append<Slots>(node);
    this.#writeWithoutStates = { id, tablesRead };
    return id;
  }

  /** Adds the `State` nodes that `addInsertOrUpdate` left out. Does nothing when there are none. */
  #addStatesLeftOut(): void {
    const write = this.#writeWithoutStates;
    if (write === undefined) return;
    this.#writeWithoutStates = undefined;
    write.tablesRead.forEach((table, position) => {
      const state = new State(table);
      const stateId = idAt(position);
      this.#nodes[position] = state;
      this.#inputs[position] = inputsWithoutEdges(state);
      this.#states.set(tableKey(table), stateId);
      this.#connect(write.id, 'state', new StateEdge(stateId, table));
    });
    const node = this.#nodes[write.id];
    if (node instanceof StatementNode) this.#addStatesWrittenBy(write.id, node);
  }

  add<Inputs extends Slots>(node: Node<Inputs>, inputs: NoInfer<InputEdges<Inputs>>): NodeId {
    this.#addStatesLeftOut();
    for (const slot of Object.values<Slot | undefined>(inputs)) {
      for (const edge of [slot ?? []].flat()) {
        this.#present(edge.from);
      }
    }
    let current: Replacement = { node, inputs, standsFor: undefined };
    const replaced: NodeId[] = [];
    let standing = this.#applyRules(current);
    while (typeof standing !== 'number' && standing !== undefined) {
      const { standsFor } = standing;
      if (standsFor !== undefined && replaced.includes(standsFor)) {
        standing = undefined;
        break;
      }
      current = standing;
      if (standsFor !== undefined) {
        replaced.push(standsFor);
      }
      standing = this.#applyRules(current);
    }
    const id = standing ?? this.#addWithInputs(current.node, current.inputs);
    for (const node of replaced) {
      this.#takeOver(node, id);
    }
    return id;
  }

  #takeOver(replaced: NodeId, by: NodeId): void {
    if (this.#readersAt(replaced).length > 0) {
      throw new InvariantError(`node ${replaced} is replaced while a node still reads it`);
    }
    if (this.#result === replaced) {
      this.#result = by;
    }
    this.#removeAt(replaced);
  }

  #applyRules({ node, inputs }: Replacement): NodeId | Replacement | undefined {
    for (const rule of this.#rules) {
      const standing = rule(this, node, inputs);
      if (standing !== undefined) {
        return standing;
      }
    }
    return undefined;
  }

  #addWithInputs(node: Node, inputs: InputEdges<Slots>): NodeId {
    const id = this.#addNode(node);
    for (const [slot, edges] of Object.entries(inputs)) {
      for (const edge of [edges ?? []].flat()) {
        this.#addEdge(id, slot, edge);
      }
    }
    return id;
  }

  stateEdgesFor(node: StatementNode, links: readonly JunctionFilterData[] = []): StateEdge[] {
    this.#addStatesLeftOut();
    return uniqueTables(
      tablesReadBy([...node.statements, ...links.map(({ linkedRows }) => linkedRows)]),
    ).map((table) => new StateEdge(this.#stateOf(table), table));
  }

  /** True when `id` can have changed the rows of `table`, also through a foreign key, and no later node can have changed them. */
  isLastWriteTo(id: NodeId, table: TableStorageCoordinate): boolean {
    if (this.#writeWithoutStates?.id === id && this.#writesDirectlyTo(id, table)) return true;
    this.#addStatesLeftOut();
    const state = this.#states.get(tableKey(table));
    return state !== undefined && edgesIn(this.#inputsAt(state)).some(({ from }) => from === id);
  }

  nodeAt(id: NodeId): Node | undefined {
    return this.#nodes[this.#present(id)];
  }

  columnsReadFrom(id: NodeId): readonly ProjectionItem[] {
    return this.#readersAt(this.#present(id)).flatMap(({ edge }) =>
      edge instanceof DataEdge ? edge.columns.map(([source]) => source) : [],
    );
  }

  replace(id: NodeId, next: Node): void {
    this.#nodes[this.#present(id)] = next;
  }

  removeUnreadFinds(): void {
    if (this.#writeWithoutStates !== undefined) return;
    const unread = this.nodes().filter(
      ([id, node]) =>
        (node instanceof Find || node instanceof FindByKeys) &&
        id !== this.#result &&
        this.#readersAt(id).length === 0,
    );
    for (const [id] of unread) {
      this.#removeAt(id);
    }
    if (unread.length > 0) {
      this.removeUnreadFinds();
    }
  }

  nodes(): readonly (readonly [NodeId, Node])[] {
    this.#addStatesLeftOut();
    const present: (readonly [NodeId, Node])[] = [];
    this.#nodes.forEach((node, position) => {
      if (node !== undefined) present.push([idAt(position), node]);
    });
    return present;
  }

  entries(): readonly Entry[] {
    return this.nodes().map(([id, node]) => ({
      id,
      node,
      inputs: this.#inputsAt(id),
      statesLeftOut: false,
    }));
  }

  /** The same as {@link entries}, but `State` nodes that were left out stay out. The write they belong to is then the only entry. */
  entriesWithoutAddingStates(): readonly Entry[] {
    const id = this.#writeWithoutStates?.id;
    const node = id === undefined ? undefined : this.#nodes[id];
    return id === undefined || node === undefined
      ? this.entries()
      : [{ id, node, inputs: this.#inputsAt(id), statesLeftOut: true }];
  }

  /** How many `State` nodes were left out before the write, one for each table it reads, and after it, one for each table it changes. Only for an entry with `statesLeftOut`. */
  countStatesLeftOut({ id, node }: Entry): {
    readonly positionsBefore: number;
    readonly positionsAfter: number;
  } {
    const statements = node instanceof StatementNode ? node.statements : [];
    return { positionsBefore: id, positionsAfter: this.#tablesWrittenBy(statements).length };
  }

  inputsOf(id: NodeId): Slots {
    this.#addStatesLeftOut();
    return this.#inputsAt(this.#present(id));
  }

  readersOf(id: NodeId): readonly Reader[] {
    this.#addStatesLeftOut();
    return this.#readersAt(this.#present(id));
  }

  /** Whether a statement of `id` writes to `table` itself. Through foreign keys it can change other tables, too. */
  #writesDirectlyTo(id: NodeId, table: TableStorageCoordinate): boolean {
    const node = this.#nodes[id];
    return (
      node instanceof StatementNode &&
      node.statements.some((ast) => {
        const target = writeOf(ast)?.target;
        return target !== undefined && tableKey(storageOf(target)) === tableKey(table);
      })
    );
  }

  #present(id: NodeId): NodeId {
    if (this.#nodes[id] === undefined) {
      throw new InvariantError(`node ${id} is not in the graph`);
    }
    return id;
  }

  #inputsAt(id: NodeId): Slots {
    return this.#inputs[id] ?? {};
  }

  #readersAt(id: NodeId): readonly Reader[] {
    return this.#readers[id] ?? [];
  }

  #removeAt(id: NodeId): void {
    for (const edge of edgesIn(this.#inputsAt(id))) {
      this.#readers[edge.from] = this.#readersAt(edge.from).filter((entry) => entry.edge !== edge);
    }
    this.#nodes[id] = undefined;
    this.#inputs[id] = {};
    this.#readers[id] = [];
  }

  #addNode<Inputs extends Slots>(node: Node<Inputs>): NodeId<Inputs> {
    const id = this.#append(node);
    if (node instanceof StatementNode) this.#addStatesWrittenBy(id, node);
    return id;
  }

  #addStatesWrittenBy(id: NodeId, node: StatementNode): void {
    for (const table of this.#tablesWrittenBy(node.statements)) {
      const state = this.#append(new State(table));
      this.#connect(state, 'write', new StateEdge(id, table));
      this.#states.set(tableKey(table), state);
    }
  }

  #reservePosition(): void {
    this.#nodes.push(undefined);
    this.#inputs.push({});
    this.#readers.push([]);
  }

  #append<Inputs extends Slots>(node: Node<Inputs>): NodeId<Inputs> {
    const id = idAt<Inputs>(this.#nodes.length);
    this.#nodes.push(node);
    this.#inputs.push(inputsWithoutEdges(node));
    this.#readers.push([]);
    return id;
  }

  #addEdge(to: NodeId, slot: string, edge: Edge<unknown>): void {
    if (edge instanceof DataEdge) {
      this.#read(edge.from, edge.columns);
    }
    this.#connect(to, slot, edge);
  }

  #connect(to: NodeId, slot: string, edge: Edge<unknown>): void {
    const current = this.#inputsAt(to)[slot];
    this.#inputs[to] = {
      ...this.#inputsAt(to),
      [slot]: Array.isArray(current) ? [...current, edge] : edge,
    };
    this.#readers[edge.from]?.push({ reader: to, edge });
  }

  #read(from: NodeId, columns: readonly ColumnMapping[]): void {
    const source = this.#nodes[from];
    if (source instanceof StatementNode) {
      this.#nodes[from] = source.withReturning(columns.map(([column]) => column));
    }
  }

  #stateOf(table: TableStorageCoordinate): NodeId {
    const current = this.#states.get(tableKey(table));
    if (current !== undefined) {
      return current;
    }
    const initial = this.#append(new State(table));
    this.#states.set(tableKey(table), initial);
    return initial;
  }

  #tablesWrittenBy(statements: readonly StatementAst[]): readonly TableStorageCoordinate[] {
    return uniqueTables(
      statements.flatMap((ast) => {
        const write = writeOf(ast);
        return write === undefined
          ? []
          : changedBy(this.#contract, write.kind, storageOf(write.target));
      }),
    );
  }
}

function idAt<Inputs extends Slots>(position: number): NodeId<Inputs> {
  return blindCast<NodeId<Inputs>, 'the position a node is added at is its id'>(position);
}

function edgesIn(slots: InputEdges<Slots>): readonly Edge<unknown>[] {
  return Object.values(slots).flatMap((slot) => slot ?? []);
}

/** The inputs of a node without edges: an empty list for each slot that takes a list, and nothing for a slot that takes one edge. */
function inputsWithoutEdges<Inputs extends Slots>(node: Node<Inputs>): Record<string, Slot> {
  const inputs: Record<string, Slot> = {};
  for (const [name, kind] of Object.entries(node.slots)) {
    if (kind === 'list') inputs[name] = [];
  }
  return inputs;
}

function tablesReadBy(statements: readonly StatementAst[]): readonly TableStorageCoordinate[] {
  return uniqueTables(statements.flatMap((ast) => collectTableSources(ast).map(storageOf)));
}

function uniqueTables(
  tables: readonly TableStorageCoordinate[],
): readonly TableStorageCoordinate[] {
  if (tables.length < 2) return tables;
  return [...new Map(tables.map((table) => [tableKey(table), table])).values()];
}

function writeOf(
  ast: StatementAst,
): { readonly kind: WriteKind; readonly target: TableSource } | undefined {
  switch (ast.kind) {
    case 'insert':
      return {
        kind: ast.onConflict?.action.kind === 'do-update-set' ? 'update' : 'insert',
        target: ast.table,
      };
    case 'update':
    case 'delete':
      return { kind: ast.kind, target: ast.table };
    case 'select':
      return undefined;
  }
}
