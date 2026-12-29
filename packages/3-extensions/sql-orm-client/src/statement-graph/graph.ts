import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ProjectionItem, TableSource } from '@internal/sql-relational-core/ast';
import { collectTableSources } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import type { TableStorageCoordinate } from '../table-scope';
import { changedBy, storageOf, tableKey, type WriteKind } from './changed-by';
import { type ColumnMapping, DataEdge, type Edge, type NodeId } from './edge';
import { Find } from './find';
import { FindByKeys } from './find-by-keys';
import type { JunctionFilterData } from './junction-filter-data';
import type { InputEdges, Node, Slot, Slots, StatementAst } from './node';
import type { Write } from './read-back-rule';
import { type Replacement, type Rule, rulesFor } from './rules';
import { State, StateEdge } from './state';
import { StatementNode } from './statement-node';

export interface Reader {
  readonly reader: NodeId;
  readonly edge: Edge<unknown>;
}

export interface Entry {
  readonly id: NodeId;
  readonly node: Node;
  readonly inputs: Slots;
}

/** The inputs of a write that is the only step. */
export const nothingTaken: Slots = Object.freeze({});

/** The first write of a graph, while nothing has asked for the states of its tables. */
interface LoneWrite {
  readonly id: NodeId;
  /** The tables it reads, whose states have the places before it. */
  readonly reads: readonly TableStorageCoordinate[];
}

/**
 * The steps of a call and what each needs from the others. Each step that reads or writes a table is linked to a `State` of it, which keeps the steps in order. Most writes are a single statement, for which no order is needed, so the states of a graph's first write are made when something asks for them: another step, or a look at the whole graph. They get the places they would have had.
 */
export class Graph {
  readonly #contract: Contract<SqlStorage>;
  readonly #rules: readonly Rule[];
  #nodes: (Node | undefined)[] = [];
  #inputs: Record<string, Slot>[] = [];
  #readers: Reader[][] = [];
  #states = new Map<string, NodeId>();
  #result: NodeId | undefined = undefined;
  #lone: LoneWrite | undefined = undefined;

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

  /** Adds a write when it is the first step, and otherwise does nothing. No rule runs for it: a rule changes a step because of what the step takes from others, and the first step takes nothing. */
  addLone(node: Write, inputs: InputEdges<Slots>): NodeId | undefined {
    if (this.#nodes.length > 0) return undefined;
    if (edgesIn(inputs).length > 0) {
      throw new InvariantError('the first step of a graph cannot take rows from another one');
    }
    const reads = uniqueTables(tablesReadBy(node.statements));
    for (const _table of reads) this.#reserve();
    const id = this.#append<Slots>(node);
    this.#lone = { id, reads };
    return id;
  }

  /** Makes the states that a lone write goes without. */
  #joinLone(): void {
    const lone = this.#lone;
    if (lone === undefined) return;
    this.#lone = undefined;
    const write = this.#nodes[lone.id];
    lone.reads.forEach((table, place) => {
      const state = idAt(place);
      const node = new State(table);
      this.#nodes[place] = node;
      this.#inputs[place] = noInputs(node);
      this.#states.set(tableKey(table), state);
      this.#connect(lone.id, 'state', new StateEdge(state, table));
    });
    if (write instanceof StatementNode) this.#addStatesAfter(lone.id, write);
  }

  add<Inputs extends Slots>(node: Node<Inputs>, inputs: NoInfer<InputEdges<Inputs>>): NodeId {
    this.#joinLone();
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
    this.#joinLone();
    return uniqueTables(
      tablesReadBy([...node.statements, ...links.map(({ linkedRows }) => linkedRows)]),
    ).map((table) => new StateEdge(this.#stateOf(table), table));
  }

  /** Whether `id` is the last step that can have changed the rows of `table`. */
  wroteLast(id: NodeId, table: TableStorageCoordinate): boolean {
    if (this.#lone?.id === id && this.#targets(id, table)) return true;
    this.#joinLone();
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
    if (this.#lone !== undefined) return;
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
    this.#joinLone();
    const present: (readonly [NodeId, Node])[] = [];
    this.#nodes.forEach((node, position) => {
      if (node !== undefined) present.push([idAt(position), node]);
    });
    return present;
  }

  entries(): readonly Entry[] {
    return this.nodes().map(([id, node]) => ({ id, node, inputs: this.#inputsAt(id) }));
  }

  /** The entries a runner goes through. A write that is the only step is run without the states of its tables, and has {@link nothingTaken} as its inputs. */
  entriesToRun(): readonly Entry[] {
    const id = this.#lone?.id;
    const node = id === undefined ? undefined : this.#nodes[id];
    return id === undefined || node === undefined
      ? this.entries()
      : [{ id, node, inputs: nothingTaken }];
  }

  /** How many states a write that is the only step goes without. It has as many places before it as it reads tables. */
  statesLeftOutBy({ id, node }: Entry): { readonly before: number; readonly after: number } {
    const statements = node instanceof StatementNode ? node.statements : [];
    return { before: id, after: this.#tablesWrittenBy(statements).length };
  }

  inputsOf(id: NodeId): Slots {
    this.#joinLone();
    return this.#inputsAt(this.#present(id));
  }

  readersOf(id: NodeId): readonly Reader[] {
    this.#joinLone();
    return this.#readersAt(this.#present(id));
  }

  #targets(id: NodeId, table: TableStorageCoordinate): boolean {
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
    if (node instanceof StatementNode) this.#addStatesAfter(id, node);
    return id;
  }

  #addStatesAfter(id: NodeId, node: StatementNode): void {
    for (const table of this.#tablesWrittenBy(node.statements)) {
      const state = this.#append(new State(table));
      this.#connect(state, 'write', new StateEdge(id, table));
      this.#states.set(tableKey(table), state);
    }
  }

  #reserve(): void {
    this.#nodes.push(undefined);
    this.#inputs.push({});
    this.#readers.push([]);
  }

  #append<Inputs extends Slots>(node: Node<Inputs>): NodeId<Inputs> {
    const id = idAt<Inputs>(this.#nodes.length);
    this.#nodes.push(node);
    this.#inputs.push(noInputs(node));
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

/** The inputs of a node before any edge is added: an empty list for each slot that holds a list. */
function noInputs<Inputs extends Slots>(node: Node<Inputs>): Record<string, Slot> {
  const inputs: Record<string, Slot> = {};
  for (const [name, kind] of Object.entries(node.slots)) {
    if (kind === 'list') inputs[name] = [];
  }
  return inputs;
}

function tablesReadBy(statements: readonly StatementAst[]): readonly TableStorageCoordinate[] {
  return uniqueTables(statements.flatMap((ast) => tableSourcesOf(ast).map(storageOf)));
}

function tableSourcesOf(ast: StatementAst): readonly TableSource[] {
  return ast.kind === 'insert' && ast.onConflict === undefined && ast.returning === undefined
    ? [ast.table]
    : collectTableSources(ast);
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
