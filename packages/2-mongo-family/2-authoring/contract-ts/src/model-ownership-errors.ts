import { ifDefined } from '@internal/utils/defined';
import type { StructuredError } from '@internal/utils/structured-error';
import type { BuildRefusal } from './build-refusals';
import { contractError } from './contract-errors';

type ModelOwnershipRefusal = Extract<
  BuildRefusal,
  {
    kind:
      | 'ownedModelHasCollection'
      | 'ownerOnVariant'
      | 'rootWithoutCollection'
      | 'referenceToModelWithoutCollection'
      | 'embeddedModelNotOwned'
      | 'embeddedModelHasCollection'
      | 'embeddedModelContainsItself'
      | 'embeddedModelIsVariant'
      | 'embedRelationOnVariant';
  }
>;

function withoutCollectionWording(
  what: 'root' | 'relation',
  model: string,
  usedNames: readonly string[],
  {
    baseModel,
    owner,
  }: { readonly baseModel: string | undefined; readonly owner: string | undefined },
): string {
  const variant = baseModel === undefined ? '' : `is a variant of "${baseModel}", which `;
  const inside = owner === undefined ? '' : `is stored inside "${owner}" and `;
  const instead = owner === undefined ? '' : ` instead of inside "${owner}"`;
  const names = [...new Set([...(baseModel === undefined ? [] : [baseModel]), ...usedNames])];
  const collections = names.map((name) => `"${name}"`).join(' or ');
  return `but "${model}" ${variant}${inside}has no collection. Remove the ${what}, or store "${baseModel ?? model}" in a collection${instead}. Earlier releases used collection ${collections} for its documents, so look there before you choose a name.`;
}

/** The error `defineContract` throws for a model, or a relation to one, that is not stored in one place. */
export function modelOwnershipError(refusal: ModelOwnershipRefusal): StructuredError {
  const { model } = refusal.key;
  switch (refusal.kind) {
    case 'ownedModelHasCollection': {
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
    case 'rootWithoutCollection': {
      const { root, baseModel, owner } = refusal;
      return contractError(
        'CONTRACT.COLLECTION_INVALID',
        `Root "${root}" names model "${model}", ${withoutCollectionWording('root', model, [model, root], refusal)}`,
        {
          meta: {
            modelName: model,
            rootName: root,
            ...ifDefined('baseModel', baseModel),
            ...ifDefined('owner', owner),
            reason: 'root-without-collection',
          },
        },
      );
    }
    case 'referenceToModelWithoutCollection': {
      const { targetModel, baseModel, owner } = refusal;
      const { relation } = refusal.key;
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `Relation "${model}.${relation}" refers to documents of model "${targetModel}", ${withoutCollectionWording('relation', targetModel, [targetModel], refusal)}`,
        {
          meta: {
            modelName: model,
            relationName: relation,
            targetModel,
            ...ifDefined('baseModel', baseModel),
            ...ifDefined('owner', owner),
            reason: 'reference-to-model-without-collection',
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
  {
    kind:
      | 'ownedModelHasCollection'
      | 'ownerOnVariant'
      | 'rootWithoutCollection'
      | 'referenceToModelWithoutCollection';
  }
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
        `, but "${embeddedModel}" is stored in collection "${refusal.collection}". Give the relation { from, to } to refer to its documents, or use a value object to store the data inside "${model}".`,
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
        `, but "${model}" is a variant of "${refusal.baseModel}", and Prisma reads and writes only the embedded models of the base. Use an optional value object field on "${model}" instead, under a name that "${refusal.baseModel}" does not use.`,
      );
  }
}
