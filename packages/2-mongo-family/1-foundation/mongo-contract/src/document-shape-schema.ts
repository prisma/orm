import { ContractFieldTypeSchema } from '@internal/contract/types';
import { scope } from 'arktype';

const StoredValueTypeSchema = ContractFieldTypeSchema.narrow((fieldType, ctx) =>
  fieldType.kind === 'union'
    ? ctx.mustBe('one type: a field of a stored document cannot hold a union of types')
    : true,
);

const documentShapeScope = scope({
  storedValueType: StoredValueTypeSchema,
  valueSetReference: {
    '+': 'reject',
    plane: "'storage'",
    namespaceId: 'string',
    entityKind: "'valueSet'",
    entityName: 'string',
    'spaceId?': 'string',
  },
  list: { '+': 'reject', elementNullable: 'boolean' },
  field: {
    '+': 'reject',
    nullable: 'boolean',
    type: 'storedValueType | embeddedDocument',
    'many?': 'false | list',
    'dict?': 'true',
    'valueSet?': 'valueSetReference',
  },
  fields: { '[string]': 'field' },
  variant: { '+': 'reject', fields: 'fields' },
  embeddedDocument: {
    '+': 'reject',
    kind: "'document'",
    fields: 'fields',
    'discriminator?': 'string',
    'variants?': { '[string]': 'variant' },
  },
  documentShape: {
    '+': 'reject',
    fields: 'fields',
    'discriminator?': 'string',
    'variants?': { '[string]': 'variant' },
  },
}).export();

/** One entry of a collection's `documentShapes`: the fields of one kind of root document, with embedded models written in place. */
export const DocumentShapeSchema = documentShapeScope.documentShape;
