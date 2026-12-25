import { AsyncIterableResult } from '@internal/framework-components/runtime';
import {
  ColumnRef,
  DerivedTableSource,
  ProjectionItem,
  type SelectAst,
} from '@internal/sql-relational-core/ast';
import type { StorageRow } from './edge';
import { withColumns } from './filtered-statement';
import type { Executed, OutputsOf, Run, StatementAst } from './node';
import type { ParentMatch } from './parent-match';
import { type Requires, requirementUnmet } from './requires';
import type { Rows } from './rows';
import { rowsResult } from './run-statement';
import type { StateEdge } from './state';
import { StatementNode } from './statement-node';

type Keyed = { keys: Rows; state: StateEdge[]; requires: Requires[] };

export class FindRelated extends StatementNode<Keyed> {
  readonly slots = { keys: 'one', state: 'list', requires: 'list' } as const;
  readonly ast: SelectAst;
  readonly match: ParentMatch;

  constructor(ast: SelectAst, match: ParentMatch) {
    super();
    this.ast = ast;
    this.match = match;
    Object.freeze(this);
  }

  get statements(): readonly StatementAst[] {
    return [this.ast];
  }

  get returns(): readonly ProjectionItem[] {
    return this.ast.projection;
  }

  override execute(inputs: OutputsOf<Keyed>, run: Run): Executed {
    if (requirementUnmet(inputs.requires)) {
      return rowsResult([]);
    }
    const statements = this.match.statementsFor(this.ast, inputs.keys);
    const generator = async function* (): AsyncGenerator<StorageRow, void, unknown> {
      for (const statement of statements) {
        yield* await run.query(statement).toArray();
      }
    };
    return new AsyncIterableResult(generator());
  }

  override withReturning(columns: readonly ProjectionItem[]): FindRelated {
    return new FindRelated(withColumnsThroughLayers(this.ast, columns), this.match);
  }
}

function withColumnsThroughLayers(ast: SelectAst, columns: readonly ProjectionItem[]): SelectAst {
  const { from } = ast;
  if (from?.kind !== 'derived-table-source') {
    return ast.withProjection(withColumns(ast.projection, columns));
  }
  const carried = columns.map((column) =>
    ProjectionItem.of(column.alias, ColumnRef.of(from.alias, column.alias), column.codec),
  );
  return ast
    .withFrom(DerivedTableSource.as(from.alias, withColumnsThroughLayers(from.query, columns)))
    .withProjection(withColumns(ast.projection, carried));
}
