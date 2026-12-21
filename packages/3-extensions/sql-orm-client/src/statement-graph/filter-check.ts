import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { ProjectionItem, SelectAst } from '@internal/sql-relational-core/ast';
import { ormError } from '../orm-errors';
import { combineWhereExprs } from '../where-utils';
import type { WrittenRowOwner } from '../written-keys';
import type { ColumnMapping, StorageRow } from './edge';
import { keyCondition } from './filter-data';
import { anyOf, withColumns } from './filtered-statement';
import { chunkKeys } from './key-chunks';
import type { Executed, OutputsOf, Run, StatementAst } from './node';
import { type Requires, requirementUnmet } from './requires';
import type { Rows } from './rows';
import { rowsResult } from './run-statement';
import type { StateEdge } from './state';
import { StatementNode } from './statement-node';

type Keyed = { keys: Rows; state: StateEdge[]; requires: Requires[] };

const KEYS_PER_STATEMENT = 500;

export interface CheckRefusals {
  /** The error when `outside` of the `written` rows fail the check. */
  readonly outside: (outside: number, written: number) => Error;
  /** The error when the queryable cannot open the transaction that rolls the write back. */
  readonly noTransaction: () => Error;
}

export function filterRefusals(method: string, modelName: string): CheckRefusals {
  return {
    outside: (outside, written) => {
      const rows = written === 1 ? 'the row' : `${outside} of the ${written} rows`;
      return ormError(
        'ORM.ARGUMENT_INVALID',
        `${method} on model "${modelName}" would write ${rows} outside the collection's filter, so it wrote nothing`,
        {
          why: `A collection filtered with where() is a set of rows, and ${method} through it may only write rows inside that set. The database checked the rows it wrote against the filter in the same transaction and rolled the write back.`,
          fix: `Give values that satisfy the filter, or call ${method} on the collection without the filter.`,
          meta: { method, model: modelName, problem: 'row-outside-filter', outside, written },
        },
      );
    },
    noTransaction: () =>
      ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${method} on model "${modelName}" through a filtered collection needs a transaction, to roll the write back when a row is outside the filter, and the queryable it runs on cannot open one`,
        { meta: { method, model: modelName, reason: 'no-transaction' } },
      ),
  };
}

/**
 * Reads the rows a write wrote back by their keys, with a condition the rows must meet, such as the collection's filter, and fails with `refusals.outside` when it finds fewer rows than keys. The write runs in a transaction with it, so the failure rolls the write back.
 */
export class FilterCheck extends StatementNode<Keyed> {
  readonly slots = { keys: 'one', state: 'list', requires: 'list' } as const;
  readonly ast: SelectAst;
  readonly keyColumns: readonly ColumnMapping[];
  readonly owner: WrittenRowOwner;
  readonly refusals: CheckRefusals;

  constructor(
    ast: SelectAst,
    keyColumns: readonly ColumnMapping[],
    owner: WrittenRowOwner,
    refusals: CheckRefusals,
  ) {
    super();
    this.ast = ast;
    this.keyColumns = Object.freeze([...keyColumns]);
    this.owner = owner;
    this.refusals = refusals;
    Object.freeze(this);
  }

  get statements(): readonly StatementAst[] {
    return [this.ast];
  }

  get returns(): readonly ProjectionItem[] {
    return this.ast.projection;
  }

  override execute(inputs: OutputsOf<Keyed>, run: Run): Executed {
    const keys = inputs.keys;
    if (requirementUnmet(inputs.requires) || keys.length === 0) {
      return rowsResult([]);
    }
    const chunks = chunkKeys(keys, {
      parameters: KEYS_PER_STATEMENT * this.keyColumns.length,
      bytes: Number.POSITIVE_INFINITY,
    });
    const { refusals } = this;
    const statementFor = (chunk: readonly StorageRow[]) => this.#statementFor(chunk);
    const generator = async function* (): AsyncGenerator<StorageRow, void, unknown> {
      const found: StorageRow[] = [];
      for (const chunk of chunks) {
        found.push(...(await run.query(statementFor(chunk)).toArray()));
      }
      if (found.length < keys.length) {
        throw refusals.outside(keys.length - found.length, keys.length);
      }
      yield* found;
    };
    return new AsyncIterableResult(generator());
  }

  #statementFor(keys: readonly StorageRow[]): SelectAst {
    const conditions = keys.map((key) => keyCondition(this.keyColumns, key));
    const existing = this.ast.where === undefined ? [] : [this.ast.where];
    return this.ast.withWhere(combineWhereExprs([...existing, anyOf(conditions)]));
  }

  override withReturning(columns: readonly ProjectionItem[]): FilterCheck {
    return new FilterCheck(
      this.ast.withProjection(withColumns(this.returns, columns)),
      this.keyColumns,
      this.owner,
      this.refusals,
    );
  }
}
