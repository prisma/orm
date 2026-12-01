import type { ContractEnum } from '@internal/contract/types';
import type { SqlPslBuildContext } from '@internal/family-sql/control';
import { mapDefault } from '@internal/family-sql/psl-build';
import type { PslFieldAttribute } from '@internal/framework-components/psl-ast';
import { nonEmptyTypeParams, type StorageColumn } from '@internal/sql-contract/types';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { PG_TEXT_CODEC_ID } from '../codec-ids';
import {
  buildAttribute,
  parseDefaultAttributeString,
  positionalArg,
} from '../psl-build/psl-literals';
import {
  refuseDefaultOutsideEnum,
  refuseSqlTextThatDoesNotReadBack,
  refuseUnwritableLiteralDefault,
} from './refusals';

/**
 * The `@default(…)` attribute for a storage column, or `undefined` when the column carries no
 * default.
 *
 * A literal prints as the PSL literal the data type of the column's codec reads back, through the
 * stack's data types, with the mapping `contract infer` uses. An enum column's default is a member
 * name, which reads as text; a domain enum's literal prints as the member name that carries it.
 * `now()` and `autoincrement()` print by name; every other function default prints as a `sql`
 * tagged literal.
 *
 * A literal is refused when the column's codec has no data type in the stack, or when no PSL
 * literal of that data type reads back as the stored value. A function default is refused when a
 * `sql` literal cannot write its text back unchanged.
 */
export function buildColumnDefault(input: {
  readonly column: StorageColumn;
  readonly pslTypeName: string;
  readonly isEnum: boolean;
  /** The domain enum the column is typed by, whose member names are the accepted default form. */
  readonly domainEnum: ContractEnum | undefined;
  readonly namespaceId: string;
  readonly tableName: string;
  readonly columnName: string;
  readonly context: SqlPslBuildContext;
}): PslFieldAttribute | undefined {
  const columnDefault = input.column.default;
  if (columnDefault === undefined) {
    return undefined;
  }
  const coordinate = `"${input.namespaceId}"."${input.tableName}"."${input.columnName}"`;

  if (input.domainEnum !== undefined && columnDefault.kind === 'literal') {
    const memberName = input.domainEnum.members.find(
      (member) => member.value === columnDefault.value,
    )?.name;
    if (memberName === undefined) {
      refuseDefaultOutsideEnum({
        coordinate,
        value: columnDefault.value,
        pslTypeName: input.pslTypeName,
      });
    }
    return buildAttribute('field', 'default', [positionalArg(memberName)]);
  }

  if (columnDefault.kind === 'function') {
    refuseSqlTextThatDoesNotReadBack({
      kind: 'default',
      coordinate,
      texts: [columnDefault.expression],
    });
  }

  const { context } = input;
  const result = mapDefault(columnDefault, {
    dataTypes: context.dataTypes,
    columnCodec: context.codecLookup.descriptorFor(
      input.isEnum ? PG_TEXT_CODEC_ID : input.column.codecId,
    ),
    typeParams: nonEmptyTypeParams(input.column.typeParams),
    list: input.column.many !== false,
  });
  if (result === undefined) {
    refuseUnwritableLiteralDefault({
      coordinate,
      written: writtenDefault(columnDefault),
      pslTypeName: input.pslTypeName,
    });
  }
  return parseDefaultAttributeString(result.attribute);
}

function writtenDefault(columnDefault: NonNullable<StorageColumn['default']>): string {
  if (columnDefault.kind === 'literal') return JSON.stringify(columnDefault.value);
  if (columnDefault.kind === 'function') return columnDefault.expression;
  const later: FutureCase = columnDefault.kind;
  throw new InvariantError(`A column default has the kind "${later}".`);
}
