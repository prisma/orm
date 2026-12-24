import type { StructuredError } from '@internal/utils/structured-error';
import type { BuildRefusal, FieldKey, RelationKey } from './build-refusals';
import { contractError } from './contract-errors';

type StoredMemberRefusal = Extract<
  BuildRefusal,
  {
    kind:
      | 'storedNameSharedWithEmbed'
      | 'documentIdOnVariant'
      | 'embeddedListAsDocumentId'
      | 'valueObjectAsDocumentId';
  }
>;

function memberOf(key: FieldKey | RelationKey): { readonly label: string; readonly name: string } {
  const [kind, name] =
    key.kind === 'field'
      ? ['field', `${key.owner.name}.${key.field}`]
      : ['relation', `${key.model}.${key.relation}`];
  return { label: `${kind} "${name}"`, name };
}

/** The error `defineContract` throws for a field or embed relation that a collection's documents cannot store as declared. */
export function storedMemberError(refusal: StoredMemberRefusal): StructuredError {
  switch (refusal.kind) {
    case 'storedNameSharedWithEmbed': {
      const [first, second] = [memberOf(refusal.other), memberOf(refusal.key)];
      return contractError(
        'CONTRACT.NAME_DUPLICATE',
        `The ${first.label} and the ${second.label} are both stored as "${refusal.storedName}" in the same documents, so one would overwrite the other. Give one of them another stored name: .mongo({ field }) on a field, storageRelations for a relation.`,
        {
          meta: {
            kind: 'field',
            name: refusal.storedName,
            first: first.name,
            second: second.name,
            reason: 'stored-name-shared-with-embed',
          },
        },
      );
    }
    case 'documentIdOnVariant': {
      const { key, baseModel } = refusal;
      const variant = key.owner.name;
      return contractError(
        'CONTRACT.COLLECTION_INVALID',
        `Variant model "${variant}" field "${key.field}" is stored as "_id", but its base "${baseModel}" declares no _id, so the collection's documents have the ObjectId that MongoDB adds. Declare the field on "${baseModel}" and remove it from "${variant}".`,
        {
          meta: {
            modelName: variant,
            fieldName: key.field,
            baseModel,
            reason: 'document-id-on-variant',
          },
        },
      );
    }
    case 'embeddedListAsDocumentId': {
      const { model, relation } = refusal.key;
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `Relation "${model}.${relation}" stores a list of "${refusal.embeddedModel}" as "_id", but MongoDB does not allow an array there. Give the relation another stored name in storageRelations, or embed one with rel.hasOne.`,
        {
          meta: {
            modelName: model,
            relationName: relation,
            embeddedModel: refusal.embeddedModel,
            reason: 'embedded-list-as-document-id',
          },
        },
      );
    }
    case 'valueObjectAsDocumentId': {
      const { key, problem } = refusal;
      return contractError(
        'CONTRACT.COLLECTION_INVALID',
        problem === 'list'
          ? `Model "${key.owner.name}" field "${key.field}" is a list and is stored as "_id", but MongoDB does not allow an array there. Remove .many(), or give the field another stored name.`
          : `Model "${key.owner.name}" field "${key.field}" is optional and is stored as "_id", but every document has an _id. Remove .optional(), or give the field another stored name.`,
        {
          meta: {
            modelName: key.owner.name,
            fieldName: key.field,
            valueObjectName: refusal.valueObject,
            reason: `value-object-document-id-${problem}`,
          },
        },
      );
    }
  }
}
