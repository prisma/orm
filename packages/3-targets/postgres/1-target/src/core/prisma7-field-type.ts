import { canonicalizeJson } from '@internal/framework-components/utils';
import { type ResolvedSqlType, resolveReportedSqlType } from '@internal/sql-contract/data-type';
import type { ReportedSqlType } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { postgresDataTypes } from './data-types';
import { dataTypeWithoutLength } from './native-type-normalizer';
import { type Prisma7ColumnType, prisma7PostgresTypes } from './prisma7-type-map';

type Prisma7Scalar = keyof typeof prisma7PostgresTypes.scalars;
type Prisma7NativeType = keyof typeof prisma7PostgresTypes.nativeTypes;

/** The scalar type Prisma 7 accepts each `@db.*` attribute on. */
const SCALAR_OF_NATIVE_TYPE: Readonly<Record<Prisma7NativeType, Prisma7Scalar>> = {
  Text: 'String',
  VarChar: 'String',
  Char: 'String',
  Uuid: 'String',
  Inet: 'String',
  Boolean: 'Boolean',
  Integer: 'Int',
  SmallInt: 'Int',
  BigInt: 'BigInt',
  Real: 'Float',
  DoublePrecision: 'Float',
  Decimal: 'Decimal',
  Timestamp: 'DateTime',
  Timestamptz: 'DateTime',
  Date: 'DateTime',
  Time: 'DateTime',
  Timetz: 'DateTime',
  Json: 'Json',
  JsonB: 'Json',
  ByteA: 'Bytes',
  Bit: 'String',
  VarBit: 'String',
  Xml: 'String',
  Oid: 'Int',
  Money: 'Decimal',
};

const NATIVE_TYPES = blindCast<
  readonly Prisma7NativeType[],
  'Object.keys of a record keyed by exactly the native type names'
>(Object.keys(SCALAR_OF_NATIVE_TYPE));

/** The order in which a `@db.*` attribute takes the parameters of a type. */
const NATIVE_TYPE_ARGUMENTS = ['length', 'precision', 'scale'] as const;

/**
 * The field type a Prisma 7 schema states a view's column with, whose type the database reports as `reported`: a scalar, with the `@db.*` attribute where the scalar alone names another type, or `Unsupported("...")` for a type Prisma 7 has no scalar for. `undefined` for an enum outside `viewSchema`, which the Prisma 7 reader refuses.
 */
export function prisma7FieldTypeOf(
  reported: ReportedSqlType,
  list: boolean,
  viewSchema: string,
): string | undefined {
  const suffix = list ? '[]' : '';
  if (reported.kind === 'enum') {
    if (reported.schema !== viewSchema) return undefined;
    return `${list ? 'a list of ' : ''}the enum that maps to ${reported.text}`;
  }
  if (reported.text === 'citext') return `String${suffix} @db.Citext`;
  const withoutLength = dataTypeWithoutLength(reported);
  const resolved =
    withoutLength === undefined
      ? resolveReportedSqlType(reported, postgresDataTypes)
      : { dataType: withoutLength, typeParams: {} };
  const native = resolved && nativeTypeOf(resolved.dataType.id);
  if (resolved === undefined || native === undefined) {
    return `Unsupported(${JSON.stringify(`${reported.text}${suffix}`)})`;
  }
  const scalar = SCALAR_OF_NATIVE_TYPE[native];
  if (scalarStates(scalar, resolved)) return `${scalar}${suffix}`;
  const args = NATIVE_TYPE_ARGUMENTS.flatMap((name) => {
    const value = resolved.typeParams[name];
    return value === undefined ? [] : [String(value)];
  });
  return `${scalar}${suffix} @db.${native}${args.length === 0 ? '' : `(${args.join(', ')})`}`;
}

function nativeTypeOf(dataTypeId: string): Prisma7NativeType | undefined {
  return NATIVE_TYPES.find(
    (name) => prisma7PostgresTypes.nativeTypes[name].dataType === dataTypeId,
  );
}

/** Whether the scalar alone states the type. On a view a scalar without an attribute states no parameters, so it does for a type reported without any. */
function scalarStates(scalar: Prisma7Scalar, reported: ResolvedSqlType): boolean {
  const { dataType, params }: Prisma7ColumnType = prisma7PostgresTypes.scalars[scalar];
  return (
    dataType === reported.dataType.id &&
    (Object.keys(reported.typeParams).length === 0 ||
      canonicalizeJson(params) === canonicalizeJson(reported.typeParams))
  );
}
