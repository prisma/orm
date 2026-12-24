import { freezeNode } from '@internal/framework-components/ir';
import type { NonExhaustive } from '@internal/utils/types';
import { SqlNode } from './sql-node';
import { StorageColumn, type StorageColumnInput } from './storage-column';

/** The control policies of a view. Prisma never creates or changes a view, so it is never `managed` or `tolerated`. */
export type ViewControlPolicy = NonExhaustive<'external' | 'observed'>;

/** Columns whose values together identify a row of a view. It is the author's statement, which Prisma doesn't compare with the database. */
export interface ViewUniqueKey {
  readonly columns: readonly string[];
}

/** A column of a view: its type, nullability and value set. A view is not written, so a column has no default. */
export type StorageViewColumnInput = Pick<
  StorageColumnInput,
  'dataType' | 'codecId' | 'nullable' | 'many' | 'typeParams' | 'valueSet'
>;

export interface StorageViewInput {
  readonly columns: Readonly<Record<string, StorageColumn | StorageViewColumnInput>>;
  readonly uniqueKeys?: ReadonlyArray<ViewUniqueKey>;
  readonly control: ViewControlPolicy;
}

/**
 * SQL Contract IR node for a database view that a model is read from, plain or materialized. The view's name is its key in the namespace's `view` map.
 *
 * `control` is always written: code that reads the policy of every entity finds one that never writes, whatever the contract's default is.
 */
export class StorageView extends SqlNode {
  readonly columns: Readonly<Record<string, StorageColumn>>;
  readonly control: ViewControlPolicy;
  declare readonly uniqueKeys?: ReadonlyArray<ViewUniqueKey>;

  constructor(input: StorageViewInput) {
    super();
    this.columns = Object.freeze(
      Object.fromEntries(
        Object.entries(input.columns).map(([name, column]) => [name, StorageColumn.from(column)]),
      ),
    );
    this.control = input.control;
    if (input.uniqueKeys !== undefined && input.uniqueKeys.length > 0) {
      this.uniqueKeys = Object.freeze(
        input.uniqueKeys.map(({ columns }) => Object.freeze({ columns })),
      );
    }
    freezeNode(this);
  }
}
