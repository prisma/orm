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
import { encodedValue } from '@internal/sql-relational-core/family-wiring';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { getAllTableColumns } from './collection-contract';
import { projectTableColumns } from './mutation-statements';
import { type AliasedTable, untakenAlias } from './table-scope';

/** A column of the parent that a relation joins on, as the parent rows hold it twice: read by its codec, and as the driver returned it. */
export interface KeyColumn {
  readonly decoded: ProjectionItem;
  readonly raw: ProjectionItem;
}

export interface KeyValue {
  readonly value: unknown;
  /** Whether the value is in the driver's form, so that no codec may encode it. */
  readonly encoded: boolean;
}

export interface NumberedKey {
  readonly number: number;
  /** One value for each column of the list. */
  readonly values: readonly KeyValue[];
}

const KEY_NUMBER = '__prisma_key';
const keyColumn = (index: number) => `${KEY_NUMBER}_${index}`;

/** The values the parent rows of an include hold in the relation's columns, as a derived table the related rows are joined to: one row per key, with the key's number. */
export class KeyList {
  readonly alias: string;
  readonly columns: readonly KeyColumn[];
  readonly #noKeys: SelectAst;

  constructor(
    contract: Contract<SqlStorage>,
    alias: string,
    parent: AliasedTable,
    columns: readonly string[],
  ) {
    this.alias = alias;
    this.columns = projectTableColumns(contract, parent, columns).map((decoded) => ({
      decoded,
      raw: ProjectionItem.of(rawAlias(contract, parent, decoded.alias), decoded.expr),
    }));
    this.#noKeys = SelectAst.noFrom()
      .withProjection([
        ProjectionItem.of(KEY_NUMBER, LiteralExpr.of(0)),
        ...this.columns.map(({ decoded }, index) =>
          ProjectionItem.of(
            keyColumn(index),
            SubqueryExpr.of(
              SelectAst.from(parent.tableSource(contract))
                .withProjection([decoded])
                .withWhere(noRow),
            ),
            decoded.codec,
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

  /** `ast` with `keys` in place of the keys its list held. The list is joined in the innermost select, below every derived table that pages or removes duplicates. */
  fill(ast: SelectAst, keys: readonly NumberedKey[]): SelectAst {
    const { from, joins } = ast;
    if (from?.kind === 'derived-table-source') {
      return ast.withFrom(DerivedTableSource.as(from.alias, this.fill(from.query, keys)));
    }
    const isList = ({ source }: JoinAst) =>
      source.kind === 'derived-table-source' && source.alias === this.alias;
    if (joins === undefined || !joins.some(isList)) {
      throw new InvariantError(
        `The statement does not join the list of keys "${this.alias}", so its rows would match no parent`,
      );
    }
    return ast.withJoins(
      joins.map((join) =>
        isList(join) ? new JoinAst(join.joinType, this.#source(keys), join.on, join.lateral) : join,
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
    const terms = keys.flatMap(({ number, values }): RawPart[] => [
      ` UNION ALL SELECT ${number}`,
      ...this.columns.flatMap(({ decoded }, index): RawPart[] => [
        ', ',
        keyParam(decoded, values[index]),
      ]),
    ]);
    return new RawExpr({
      parts: [noRow, ...terms],
      returns: { nullable: false },
    });
  }
}

function keyParam({ alias, codec }: ProjectionItem, key: KeyValue | undefined): ParamRef {
  if (key === undefined) {
    throw new InvariantError(`A key of the list has no value for column "${alias}"`);
  }
  return ParamRef.of(key.encoded ? encodedValue(key.value) : key.value, {
    name: alias,
    ...ifDefined('codec', codec),
  });
}

/** A name for a column as the driver returns it: by its position, because PostgreSQL cuts a name after 63 bytes, and one that no column of the parent has. */
function rawAlias(contract: Contract<SqlStorage>, parent: AliasedTable, column: string): string {
  const columns = getAllTableColumns(
    contract,
    parent.storage.namespaceId,
    parent.storage.tableName,
  );
  const names = new Set(columns.map((name) => name.toLowerCase()));
  return untakenAlias(`__prisma_raw_${columns.indexOf(column)}`, (alias) => names.has(alias));
}

const noRow = BinaryExpr.eq(LiteralExpr.of(1), LiteralExpr.of(0));
