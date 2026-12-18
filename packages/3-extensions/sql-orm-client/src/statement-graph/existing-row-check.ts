import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { ProjectionItem, SelectAst } from '@internal/sql-relational-core/ast';
import { ormError } from '../orm-errors';
import type { WrittenRowOwner } from '../written-keys';
import type { StorageRow } from './edge';
import type { Executed, OutputsOf, Run, StatementAst } from './node';
import { type Requires, requirementUnmet } from './requires';
import { rowsResult } from './run-statement';
import type { StateEdge } from './state';
import { StatementNode } from './statement-node';

type Inputs = { state: StateEdge[]; requires: Requires[] };

/**
 * Before an `upsert()` through a filtered collection, reads the row its conflict values match, if one exists, and fails with `ORM.ARGUMENT_INVALID` when that row is outside the collection's filter, so the upsert cannot update a row outside it. `existing` reads the row by its conflict values, locking it where the database can; `inside` reads it by the same values with the filter.
 */
export class ExistingRowCheck extends StatementNode<Inputs> {
  readonly slots = { state: 'list', requires: 'list' } as const;
  readonly existing: SelectAst;
  readonly inside: SelectAst;
  readonly owner: WrittenRowOwner;

  constructor(existing: SelectAst, inside: SelectAst, owner: WrittenRowOwner) {
    super();
    this.existing = existing;
    this.inside = inside;
    this.owner = owner;
    Object.freeze(this);
  }

  get statements(): readonly StatementAst[] {
    return [this.existing, this.inside];
  }

  get returns(): readonly ProjectionItem[] {
    return [];
  }

  override execute(inputs: OutputsOf<Inputs>, run: Run): Executed {
    if (requirementUnmet(inputs.requires)) {
      return rowsResult([]);
    }
    const { existing, inside, owner } = this;
    const generator = async function* (): AsyncGenerator<StorageRow, void, unknown> {
      const found = await run.query(existing).toArray();
      if (found.length === 0) {
        return;
      }
      if ((await run.query(inside).toArray()).length < found.length) {
        throw ormError(
          'ORM.ARGUMENT_INVALID',
          `upsert() on model "${owner.modelName}" would update a row outside the collection's filter, so it wrote nothing`,
          {
            why: 'A collection filtered with where() is a set of rows, and upsert() through it may only update a row inside that set. The row its conflict values match exists and is outside the filter.',
            fix: 'Give conflict values of a row inside the filter, or call upsert() on the collection without the filter.',
            meta: {
              method: 'upsert()',
              model: owner.modelName,
              problem: 'existing-row-outside-filter',
            },
          },
        );
      }
      yield* found;
    };
    return new AsyncIterableResult(generator());
  }

  override withReturning(_columns: readonly ProjectionItem[]): ExistingRowCheck {
    return this;
  }
}
