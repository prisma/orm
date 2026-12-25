import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  DerivedTableSource,
  JoinAst,
  LiteralExpr,
  ParamRef,
  ProjectionItem,
  RawExpr,
  type RawPart,
  SelectAst,
  SubqueryExpr,
} from '@internal/sql-relational-core/ast';
import { ifDefined } from '@internal/utils/defined';
import { projectTableColumns } from '../mutation-statements';
import type { AliasedTable } from '../table-scope';
import type { StorageRow } from './edge';
import type { NumberedKey } from './number-keys';

const KEY_NUMBER = '__prisma_key';
const keyColumn = (index: number) => `${KEY_NUMBER}_${index}`;

/** The values the parent rows of an include hold in the relation's columns, as a derived table the related rows are joined to: one row per key, with the key's number. */
export class KeyList {
  readonly alias: string;
  readonly columns: readonly ProjectionItem[];
  readonly #noKeys: SelectAst;

  constructor(
    contract: Contract<SqlStorage>,
    alias: string,
    parent: AliasedTable,
    columns: readonly string[],
  ) {
    this.alias = alias;
    this.columns = projectTableColumns(contract, parent, columns);
    this.#noKeys = SelectAst.noFrom()
      .withProjection([
        ProjectionItem.of(KEY_NUMBER, LiteralExpr.of(0)),
        ...this.columns.map((column, index) =>
          ProjectionItem.of(
            keyColumn(index),
            SubqueryExpr.of(
              SelectAst.from(parent.tableSource(contract))
                .withProjection([column])
                .withWhere(noRow),
            ),
            column.codec,
          ),
        ),
      ])
      .withWhere(noRow);
    Object.freeze(this);
  }

  get number(): ColumnRef {
    return ColumnRef.of(this.alias, KEY_NUMBER);
  }

  get columnRefs(): readonly ColumnRef[] {
    return this.columns.map((_, index) => ColumnRef.of(this.alias, keyColumn(index)));
  }

  joinedOn(on: AnyExpression): JoinAst {
    return JoinAst.inner(this.#source([]), on);
  }

  /** `ast` with `keys` in place of the keys its list held. */
  fill(ast: SelectAst, keys: readonly NumberedKey[]): SelectAst {
    const { from, joins } = ast;
    if (from?.kind === 'derived-table-source') {
      return ast.withFrom(DerivedTableSource.as(from.alias, this.fill(from.query, keys)));
    }
    return ast.withJoins(
      (joins ?? []).map((join) =>
        join.source.kind === 'derived-table-source' && join.source.alias === this.alias
          ? new JoinAst(join.joinType, this.#source(keys), join.on, join.lateral)
          : join,
      ),
    );
  }

  #source(keys: readonly NumberedKey[]): DerivedTableSource {
    return DerivedTableSource.as(
      this.alias,
      keys.length === 0 ? this.#noKeys : this.#noKeys.withWhere(this.#noRowThenKeys(keys)),
    );
  }

  /**
   * `1 = 0 UNION ALL SELECT 0, $1 UNION ALL SELECT 1, $2 …`, one term per key. It is raw because the syntax tree has no node for a `UNION` or a list of rows, and its node kinds are closed until 9.0 (ADR 341); such a node would replace it. The select before it returns no row and gives each column the type and collation of the parent's column, so the database compares as it would in a join with the parent.
   */
  #noRowThenKeys(keys: readonly NumberedKey[]): RawExpr {
    const terms = keys.flatMap(({ number, key }): RawPart[] => [
      ` UNION ALL SELECT ${number}`,
      ...this.columns.flatMap((column): RawPart[] => [', ', this.#param(column, key)]),
    ]);
    return new RawExpr({
      parts: [noRow, ...terms],
      returns: { nullable: false },
    });
  }

  #param(column: ProjectionItem, key: StorageRow): ParamRef {
    return ParamRef.of(key[column.alias], {
      name: column.alias,
      ...ifDefined('codec', column.codec),
    });
  }
}

const noRow = BinaryExpr.eq(LiteralExpr.of(1), LiteralExpr.of(0));
