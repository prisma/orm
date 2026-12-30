import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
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
  /** The error when the contract does not require `conn.interactiveTransactions`, which the write and its check run in. */
  readonly capabilityMissing: () => Error;
  /** The error when `table` has no key to read the written rows back by. */
  readonly identityMissing: (table: string) => Error;
  /** The error when an upsert's conflict column `column` is null without RETURNING, so its row cannot be read back. */
  readonly nullConflictValue: (column: string) => Error;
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
          nextActions: [
            {
              kind: 'user-choice',
              label: `Give values that satisfy the filter, or call ${method} on the collection without the filter.`,
            },
          ],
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
    capabilityMissing: () =>
      ormError(
        'ORM.CAPABILITY_MISSING',
        capabilityUnavailableMessage(
          `\`${method}\` through a filtered collection on model "${modelName}"`,
          ['conn.interactiveTransactions'],
          'It writes the rows, then reads them back with the filter in the same transaction, and rolls the write back when a row is outside the filter.',
        ),
        { meta: { capability: 'conn.interactiveTransactions', method, model: modelName } },
      ),
    identityMissing: (table) =>
      ormError(
        'ORM.ROW_IDENTITY_MISSING',
        `Cannot check ${method} through a filtered collection of model "${modelName}": table "${table}" has no primary key, and no unique constraint whose columns are all NOT NULL, to read the written rows back by.`,
        { meta: { model: modelName, table, method } },
      ),
    nullConflictValue: (column) =>
      ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${method} through a filtered collection on model "${modelName}" cannot check its row against the filter: its conflict column "${column}" is null, so the row cannot be read back by its conflict values, and without RETURNING the database does not report the row's key. Give the conflict column a value, or call ${method} on the collection without the filter.`,
        { meta: { method, model: modelName, reason: 'null-conflict-value' } },
      ),
  };
}

export interface CheckedVariant {
  /** The variant's discriminator value. */
  readonly value: string;
  /** The name of the variant's model. */
  readonly modelName: string;
}

function upsertOn(variant: CheckedVariant, modelName: string): string {
  return `\`upsert()\` on variant "${variant.modelName}" of model "${modelName}"`;
}

/** The error when an `upsert()` on a variant stored in its own table runs on a contract that does not require `db.returning`. */
export function returningMissing(variant: CheckedVariant, modelName: string): Error {
  return ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(
      upsertOn(variant, modelName),
      ['db.returning'],
      "The variant is stored in its own table, and its row there is written under the key the base table's upsert returns.",
    ),
    {
      meta: {
        capability: 'returning',
        method: 'upsert()',
        model: modelName,
        variant: variant.value,
      },
    },
  );
}

/** The refusals of the check that the row an `upsert()` on `variant` wrote is a row of that variant. */
export function variantRefusals(
  variant: CheckedVariant,
  modelName: string,
  conflictColumns: readonly string[],
): CheckRefusals {
  const method = 'upsert()';
  const on = `upsert() on variant "${variant.modelName}" of model "${modelName}"`;
  const meta = { method, model: modelName, variant: variant.value };
  return {
    outside: () =>
      ormError(
        'ORM.VARIANT_KEY_CONFLICT',
        `${on} found its conflict values (${conflictColumns.join(', ')}) on a row of another variant, so it wrote nothing`,
        {
          why: `The variants of model "${modelName}" share its key, and upsert() on a variant may only create or update a row of that variant.`,
          nextActions: [
            {
              kind: 'user-choice',
              label: `Give conflict values no row of another variant holds, or update that row through "${modelName}" without variant().`,
            },
          ],
          meta,
        },
      ),
    noTransaction: () =>
      ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${on} needs a transaction, to roll the upsert back when its conflict values are on a row of another variant, and the queryable it runs on cannot open one`,
        { meta: { ...meta, reason: 'no-transaction' } },
      ),
    capabilityMissing: () =>
      ormError(
        'ORM.CAPABILITY_MISSING',
        capabilityUnavailableMessage(
          upsertOn(variant, modelName),
          ['conn.interactiveTransactions'],
          'It upserts the row, then reads it back as a row of the variant in the same transaction, and rolls the upsert back when a row of another variant holds its conflict values.',
        ),
        { meta: { ...meta, capability: 'conn.interactiveTransactions' } },
      ),
    identityMissing: (table) =>
      ormError(
        'ORM.ROW_IDENTITY_MISSING',
        `Cannot check ${on}: table "${table}" has no primary key, and no unique constraint whose columns are all NOT NULL, to read the upserted row back by.`,
        { meta: { ...meta, table } },
      ),
    nullConflictValue: (column) =>
      ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${on} cannot check that its row is a row of the variant: its conflict column "${column}" is null, so the row cannot be read back by its conflict values, and without RETURNING the database does not report the row's key. Give the conflict column a value.`,
        { meta: { ...meta, reason: 'null-conflict-value' } },
      ),
  };
}

/** On a collection narrowed to a variant, reads the rows that failed the check with the variant's condition alone, so a row of another variant fails with `refusal` instead of the check's own refusal. */
export interface OtherVariantRows {
  readonly ast: SelectAst;
  readonly refusal: () => Error;
}

/**
 * Reads the rows a write wrote back by their keys, with a condition the rows must meet, such as the collection's filter, and fails with `refusals.outside` when it finds fewer rows than keys. The write runs in a transaction with it, so the failure rolls the write back.
 */
export class WrittenRowCheck extends StatementNode<Keyed> {
  readonly slots = { keys: 'one', state: 'list', requires: 'list' } as const;
  readonly ast: SelectAst;
  readonly keyColumns: readonly ColumnMapping[];
  readonly owner: WrittenRowOwner;
  readonly refusals: CheckRefusals;
  readonly otherVariant: OtherVariantRows | undefined;

  constructor(
    ast: SelectAst,
    keyColumns: readonly ColumnMapping[],
    owner: WrittenRowOwner,
    refusals: CheckRefusals,
    otherVariant: OtherVariantRows | undefined,
  ) {
    super();
    this.ast = ast;
    this.keyColumns = Object.freeze([...keyColumns]);
    this.owner = owner;
    this.refusals = refusals;
    this.otherVariant = otherVariant;
    Object.freeze(this);
  }

  get statements(): readonly StatementAst[] {
    return this.otherVariant === undefined ? [this.ast] : [this.ast, this.otherVariant.ast];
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
    return new AsyncIterableResult(this.#checkedRows(chunks, keys.length, run));
  }

  async *#checkedRows(
    chunks: readonly (readonly StorageRow[])[],
    written: number,
    run: Run,
  ): AsyncGenerator<StorageRow, void, unknown> {
    const { ast, refusals, otherVariant } = this;
    const found = await this.#rowsOf(ast, chunks, run);
    if (found.length < written) {
      if (
        otherVariant !== undefined &&
        (await this.#rowsOf(otherVariant.ast, chunks, run)).length < written
      ) {
        throw otherVariant.refusal();
      }
      throw refusals.outside(written - found.length, written);
    }
    yield* found;
  }

  async #rowsOf(
    ast: SelectAst,
    chunks: readonly (readonly StorageRow[])[],
    run: Run,
  ): Promise<readonly StorageRow[]> {
    const rows: StorageRow[] = [];
    for (const chunk of chunks) {
      rows.push(...(await run.query(this.#statementFor(ast, chunk)).toArray()));
    }
    return rows;
  }

  #statementFor(ast: SelectAst, keys: readonly StorageRow[]): SelectAst {
    const conditions = keys.map((key) => keyCondition(this.keyColumns, key));
    const existing = ast.where === undefined ? [] : [ast.where];
    return ast.withWhere(combineWhereExprs([...existing, anyOf(conditions)]));
  }

  override withReturning(columns: readonly ProjectionItem[]): WrittenRowCheck {
    return new WrittenRowCheck(
      this.ast.withProjection(withColumns(this.returns, columns)),
      this.keyColumns,
      this.owner,
      this.refusals,
      this.otherVariant,
    );
  }
}
