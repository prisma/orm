import { ContractFieldTypeSchema, ContractValueObjectFieldSchema } from '@internal/contract/types';
import { DATA_TYPE_ID_PATTERN } from '@internal/framework-components/codec';
import { scope, type } from 'arktype';

const StoredScalarTypeSchema = type({
  '+': 'reject',
  kind: "'scalar'",
  codecId: 'string',
  dataType: DATA_TYPE_ID_PATTERN,
  'typeParams?': 'Record<string, unknown>',
});

const ValueObjectReferenceSchema = ContractFieldTypeSchema.extract({ kind: "'valueObject'" });

/** A scalar of a value object names no data type in a contract that 8.0.1 wrote. */
const ValueObjectMemberTypeSchema = StoredScalarTypeSchema.merge({
  'dataType?': DATA_TYPE_ID_PATTERN,
})
  .onUndeclaredKey('reject')
  .or(ValueObjectReferenceSchema);

/** The framework's value object schema, whose scalars also name the data type they are stored as. */
export const MongoStorageValueObjectSchema = type({
  '+': 'reject',
  fields: type({
    '[string]': ContractValueObjectFieldSchema.merge({
      type: ValueObjectMemberTypeSchema.or({
        '+': 'reject',
        kind: "'union'",
        members: ValueObjectMemberTypeSchema.array(),
      }),
    }).onUndeclaredKey('reject'),
  }),
});

const documentKeys = {
  '+': 'reject',
  fields: 'fields',
  'discriminator?': 'string',
  'variants?': { '[string]': { '+': 'reject', fields: 'fields' } },
} as const;

/** One entry of a collection's `documentShapes`: the fields that the documents of one root model hold, with embedded models written in place. No field is a union of types. */
export const DocumentShapeSchema = scope({
  storedType: StoredScalarTypeSchema.or(ValueObjectReferenceSchema),
  valueSetReference: {
    '+': 'reject',
    plane: "'storage'",
    namespaceId: 'string',
    entityKind: "'valueSet'",
    entityName: 'string',
    'spaceId?': 'string',
  },
  field: {
    '+': 'reject',
    nullable: 'boolean',
    type: 'storedType | embeddedDocument',
    'many?': ['false', '|', { '+': 'reject', elementNullable: 'boolean' }],
    'dict?': 'true',
    'valueSet?': 'valueSetReference',
  },
  fields: { '[string]': 'field' },
  embeddedDocument: { ...documentKeys, kind: "'document'" },
  documentShape: documentKeys,
}).export().documentShape;
