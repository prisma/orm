import type { StructuredError } from '@internal/utils/structured-error';
import type { BuildRefusal } from './build-refusals';
import { contractError } from './contract-errors';

type ModelOwnershipRefusal = Extract<
  BuildRefusal,
  {
    kind:
      | 'ownedModelWithCollection'
      | 'ownerOnVariant'
      | 'referenceToOwnedModel'
      | 'embeddedModelNotOwned'
      | 'embeddedModelHasCollection'
      | 'embeddedModelContainsItself'
      | 'embeddedModelIsVariant'
      | 'embedRelationOnVariant';
  }
>;

/** The error `defineContract` throws for a model, or a relation to one, that is not stored in one place. */
export function modelOwnershipError(refusal: ModelOwnershipRefusal): StructuredError {
  const { model } = refusal.key;
  switch (refusal.kind) {
    case 'ownedModelWithCollection': {
      const { owner, collection } = refusal;
      return contractError(
        'CONTRACT.COLLECTION_INVALID',
        `Model "${model}" has owner "${owner}" and collection "${collection}", but a model is stored in one place only. If "${owner}" embeds it, remove the collection. Otherwise remove the owner.`,
        { meta: { modelName: model, owner, collection, reason: 'owned-model-has-collection' } },
      );
    }
    case 'ownerOnVariant': {
      const { owner, baseModel } = refusal;
      return contractError(
        'CONTRACT.COLLECTION_INVALID',
        `Model "${model}" has owner "${owner}", but it is a variant of "${baseModel}" and is stored with it. Remove the owner.`,
        { meta: { modelName: model, owner, baseModel, reason: 'owner-on-variant' } },
      );
    }
    case 'referenceToOwnedModel': {
      const { targetModel, owner } = refusal;
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `Relation "${model}.${refusal.key.relation}" refers to documents of model "${targetModel}", but "${targetModel}" is stored inside "${owner}" and has no collection. Remove the relation, or store "${targetModel}" in a collection instead of inside "${owner}".`,
        {
          meta: {
            modelName: model,
            relationName: refusal.key.relation,
            targetModel,
            owner,
            reason: 'reference-to-owned-model',
          },
        },
      );
    }
    default:
      return embedRelationError(refusal);
  }
}

type EmbedRelationRefusal = Exclude<
  ModelOwnershipRefusal,
  { kind: 'ownedModelWithCollection' | 'ownerOnVariant' | 'referenceToOwnedModel' }
>;

function embedRelationError(refusal: EmbedRelationRefusal): StructuredError {
  const { embeddedModel } = refusal;
  const { model, relation } = refusal.key;
  const refused = (reason: string, why: string) =>
    contractError(
      'CONTRACT.RELATION_INVALID',
      `Relation "${model}.${relation}" embeds model "${embeddedModel}"${why}`,
      { meta: { modelName: model, relationName: relation, embeddedModel, reason } },
    );
  switch (refusal.kind) {
    case 'embeddedModelNotOwned':
      return refused(
        'embedded-model-not-owned',
        `, but "${embeddedModel}" does not belong to "${model}". If only "${model}" embeds it, set owner: '${model}' on "${embeddedModel}". Otherwise use a value object.`,
      );
    case 'embeddedModelHasCollection':
      return refused(
        'embedded-model-has-collection',
        `, but "${embeddedModel}" is stored in collection "${refusal.collection}". Give the relation { from, to } to refer to its documents, or use a value object to hold a copy.`,
      );
    case 'embeddedModelContainsItself':
      return refused(
        'embedded-model-contains-itself',
        `${embeddedModel === model ? ' in itself' : `, but "${model}" is stored inside "${embeddedModel}"`}. A model cannot be stored inside its own documents. Use a value object, which may contain itself.`,
      );
    case 'embeddedModelIsVariant':
      return refused(
        'embedded-model-is-variant',
        `, but "${embeddedModel}" is a variant of "${refusal.baseModel}" and is stored with it. Use a value object instead.`,
      );
    case 'embedRelationOnVariant':
      return refused(
        'embed-relation-on-variant',
        `, but "${model}" is a variant of "${refusal.baseModel}", and Prisma reads and writes only the embedded models of the base. Use an optional value object field on "${model}" instead.`,
      );
  }
}
