import { canonicalizeJson } from '@internal/framework-components/utils';
import { nonEmptyTypeParams } from './ir/storage-type-instance';

/**
 * The type of a field as the column it maps stores it, read alike from a contract source's model fields and from a contract's domain fields. A value object field is typed by the value object alone; its column's codec is the target's storage type for value objects.
 */
export type SqlFieldType =
  | {
      readonly kind: 'scalar';
      readonly codecId: string;
      readonly typeParams: Record<string, unknown> | undefined;
      readonly many: boolean;
      /** The name of the enum that types the field, if one does. */
      readonly enumName: string | undefined;
    }
  | {
      readonly kind: 'valueObject';
      readonly valueObjectName: string;
      readonly many: boolean;
    };

/**
 * Whether two fields give a column the same type: the same codec and type parameters, both lists or neither, and the same enum; or the same value object, both lists or neither. Two fields that may share a column must have the same type; optionality may differ.
 */
export function sameSqlFieldType(a: SqlFieldType, b: SqlFieldType): boolean {
  return sqlFieldTypeKey(a) === sqlFieldTypeKey(b);
}

/** {@link sameSqlFieldType} without whether the fields are lists, for a message that names the list shape apart. */
export function sameSqlFieldElementType(a: SqlFieldType, b: SqlFieldType): boolean {
  return sqlFieldTypeKey({ ...a, many: false }) === sqlFieldTypeKey({ ...b, many: false });
}

function sqlFieldTypeKey(type: SqlFieldType): string {
  return canonicalizeJson(
    type.kind === 'valueObject'
      ? { valueObject: type.valueObjectName, many: type.many }
      : {
          codecId: type.codecId,
          typeParams: nonEmptyTypeParams(type.typeParams) ?? null,
          many: type.many,
          enum: type.enumName ?? null,
        },
  );
}

/** How a message names a field type: `"pg/text@1"`, with its type parameters, an enum or a value object, and `a list of` for a list. */
export function describeSqlFieldType(type: SqlFieldType): string {
  const element =
    type.kind === 'valueObject'
      ? `value object "${type.valueObjectName}"`
      : [
          `"${type.codecId}"`,
          ...(nonEmptyTypeParams(type.typeParams) === undefined
            ? []
            : [canonicalizeJson(nonEmptyTypeParams(type.typeParams))]),
          ...(type.enumName === undefined ? [] : [`of enum "${type.enumName}"`]),
        ].join(' ');
  return type.many ? `a list of ${element}` : element;
}
