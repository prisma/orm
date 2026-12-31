import type {
  ContractFieldType,
  ContractValueObject,
  ContractValueObjectField,
  ScalarFieldType,
  ValueObjectReference,
} from '@internal/contract/types';
import { InvariantError } from '@internal/utils/invariant-error';

/** The type of a scalar in storage: the codec with which the application reads it, and the data type the database stores (ADR 360). */
export interface MongoStoredScalarType extends ScalarFieldType {
  readonly dataType: string;
}

export type MongoStoredFieldType =
  | MongoStoredScalarType
  | ValueObjectReference
  | {
      readonly kind: 'union';
      readonly members: ReadonlyArray<MongoStoredScalarType | ValueObjectReference>;
    };

/** A value object's field in storage. Its scalars name no data type only in a contract that 8.0.1 wrote. */
export type MongoValueObjectField = Omit<ContractValueObjectField, 'type'> & {
  readonly type: ContractFieldType | MongoStoredFieldType;
};

/** The id of the data type that a codec stores. */
export type DataTypeOfCodec = (codecId: string) => string;

/** `type` as storage records it. */
export function storedTypeOf(
  type: ContractFieldType,
  dataTypeOf: DataTypeOfCodec,
): MongoStoredFieldType {
  const memberOf = (member: ScalarFieldType | ValueObjectReference) =>
    member.kind === 'scalar' ? { ...member, dataType: dataTypeOf(member.codecId) } : member;
  switch (type.kind) {
    case 'scalar':
    case 'valueObject':
      return memberOf(type);
    case 'union':
      return { kind: 'union', members: type.members.map(memberOf) };
    default:
      throw new InvariantError(`Storage cannot record a field type of kind "${type.kind}"`);
  }
}

/** `valueObjects` as storage records them. */
export function storedValueObjectsOf(
  valueObjects: Readonly<Record<string, ContractValueObject>>,
  dataTypeOf: DataTypeOfCodec,
): Record<string, { readonly fields: Readonly<Record<string, MongoValueObjectField>> }> {
  return Object.fromEntries(
    Object.entries(valueObjects).map(([name, { fields }]) => [
      name,
      {
        fields: Object.fromEntries(
          Object.entries(fields).map(([fieldName, field]) => [
            fieldName,
            { ...field, type: storedTypeOf(field.type, dataTypeOf) },
          ]),
        ),
      },
    ]),
  );
}
