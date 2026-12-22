import {
  type AnyExpression,
  BinaryExpr,
  type JoinAst,
  ListExpression,
  SelectAst,
  SubqueryExpr,
  type TableSource,
} from '@internal/sql-relational-core/ast';
import { type ColumnMapping, DataEdge, type NodeId, type StorageRow } from './edge';
import { keyCondition } from './filter-data';

export class JunctionFilterData extends DataEdge<AnyExpression> {
  readonly junction: TableSource;
  readonly joins: readonly JoinAst[];
  readonly targets: readonly ColumnMapping[];

  constructor(
    from: NodeId,
    columns: readonly ColumnMapping[],
    junction: TableSource,
    targets: readonly ColumnMapping[],
    joins: readonly JoinAst[] = [],
  ) {
    super(from, columns);
    this.junction = junction;
    this.joins = Object.freeze([...joins]);
    this.targets = Object.freeze([...targets]);
    Object.freeze(this);
  }

  /** The rows of the junction and the tables joined to it, before the condition on their keys. */
  get linkedRows(): SelectAst {
    const rows = SelectAst.from(this.junction);
    return this.joins.length === 0 ? rows : rows.withJoins([...this.joins]);
  }

  override output(sourceRow: StorageRow): AnyExpression {
    const keys = this.targets.map(([, target]) => target.expr);
    const [only, ...others] = keys;
    return BinaryExpr.in(
      only !== undefined && others.length === 0 ? only : ListExpression.of(keys),
      SubqueryExpr.of(
        this.linkedRows
          .withProjection(this.targets.map(([child]) => child))
          .withWhere(keyCondition(this.columns, sourceRow)),
      ),
    );
  }
}
