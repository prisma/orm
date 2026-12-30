import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import type {
  DeleteAst,
  InsertAst,
  SelectAst,
  SqlStatementStats,
  UpdateAst,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { Edge, NodeId, StorageRow } from './edge';
import type { Graph } from './graph';

export type StatementAst = SelectAst | InsertAst | UpdateAst | DeleteAst;

export type Slot = Edge<unknown> | Edge<unknown>[];

export type Slots = Record<string, Slot>;

export type InputEdges<Inputs extends Slots> = {
  readonly [Name in keyof Inputs]?: Inputs[Name];
};

type OutputOf<E> = E extends Edge<infer Output> ? Output : never;

type OutputsOfSlot<S> = S extends Edge<unknown>[]
  ? readonly (readonly OutputOf<S[number]>[])[] | null
  : readonly OutputOf<S>[];

export type OutputsOf<Inputs extends Slots> = {
  readonly [Name in keyof Inputs]: OutputsOfSlot<Inputs[Name]>;
};

export type Executed = AsyncIterableResult<StorageRow> | Promise<SqlStatementStats>;

export interface Run {
  readonly context: ExecutionContext;
  /** Read the result with `toArray()`: `await` on it takes one more microtask, and statements that start together would be sent in another order. */
  query(ast: StatementAst): AsyncIterableResult<StorageRow>;
  execute(ast: StatementAst): Promise<SqlStatementStats>;
}

export type SlotLayout<Inputs extends Slots> = {
  readonly [Name in keyof Inputs]: Inputs[Name] extends Edge<unknown>[]
    ? 'list'
    : Inputs[Name] extends Edge<unknown>
      ? 'one'
      : 'list' | 'one';
};

export abstract class Node<Inputs extends Slots = Slots> {
  abstract readonly slots: SlotLayout<Inputs>;

  /** Set by `DeletedRows` only: the caller's hidden columns are computed from this slot's source, whose rows it returns a subset of. */
  readonly passesRowsOf: (keyof Inputs & string) | undefined = undefined;

  abstract execute(inputs: OutputsOf<Inputs>, run: Run): Executed;

  checkIfCanRun(_graph: Graph, _id: NodeId, _context: ExecutionContext): void {}
}
