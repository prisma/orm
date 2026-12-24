import type { StructuredError } from '@internal/utils/structured-error';
import type { BuildRefusal } from './build-refusals';
import { contractError } from './contract-errors';

type EmbedRelationRefusal = Extract<
  BuildRefusal,
  {
    kind:
      | 'embeddedModelNotOwned'
      | 'embeddedModelContainsItself'
      | 'embeddedModelIsVariant'
      | 'embedRelationSharedWithBase';
  }
>;

function notOwnedWording(
  refusal: Extract<BuildRefusal, { kind: 'embeddedModelNotOwned' }>,
): string {
  const { embeddedModel, owner, collection } = refusal;
  const { model } = refusal.key;
  if (collection !== undefined) {
    return `is stored in its own collection "${collection}", and a model is stored in one place only. To refer to the documents of "${collection}", give the relation { from, to }. To store "${embeddedModel}" only inside "${model}", remove its collection${owner === model ? '' : ` and set owner: '${model}'`}. To keep a copy of its data in "${model}", use a value object.`;
  }
  if (owner !== undefined) {
    return `belongs to model "${owner}", and a model is stored in one place only. Declare a separate model with owner: '${model}', or use a value object, which several models can hold.`;
  }
  return `does not say which model it belongs to. Add owner: '${model}' to model "${embeddedModel}". If several models hold this data, use a value object instead.`;
}

/** The error `defineContract` throws for an embed relation the builder refuses. */
export function embedRelationError(refusal: EmbedRelationRefusal): StructuredError {
  const { model, relation } = refusal.key;
  const meta = { modelName: model, relationName: relation };
  if (refusal.kind === 'embedRelationSharedWithBase') {
    const { baseModel, baseMember, storedName } = refusal;
    const sameName = baseMember.kind === 'relation' && baseMember.name === relation;
    return contractError(
      'CONTRACT.NAME_DUPLICATE',
      sameName
        ? `Variant model "${model}" embeds a model through relation "${relation}", but its base "${baseModel}" already has a relation "${relation}". A variant has its base's relations too, so give this relation another name.`
        : `Variant model "${model}" relation "${relation}" is stored as "${storedName}", which its base "${baseModel}" stores ${baseMember.kind} "${baseMember.name}" under. A variant's documents hold its base's fields and embedded models too, so give the relation another stored name in storageRelations.`,
      {
        meta: {
          kind: 'relation',
          name: sameName ? relation : storedName,
          first: `${baseModel}.${baseMember.name}`,
          second: `${model}.${relation}`,
          reason: sameName ? 'relation-name-shared-with-base' : 'stored-name-shared-with-base',
        },
      },
    );
  }
  const { embeddedModel } = refusal;
  const embeds = `Relation "${model}.${relation}" embeds model "${embeddedModel}"`;
  switch (refusal.kind) {
    case 'embeddedModelNotOwned':
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `${embeds}, but "${embeddedModel}" ${notOwnedWording(refusal)}`,
        { meta: { ...meta, embeddedModel, reason: 'embedded-model-not-owned' } },
      );
    case 'embeddedModelContainsItself':
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `${embeds}${embeddedModel === model ? ' in itself' : `, but "${model}" is itself stored inside "${embeddedModel}"`}. A model cannot be stored inside its own documents. To refer to other documents, store "${embeddedModel}" in a collection and give the relation { from, to }. To nest data inside one document, use a value object, which may contain itself.`,
        { meta: { ...meta, embeddedModel, reason: 'embedded-model-contains-itself' } },
      );
    case 'embeddedModelIsVariant':
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `${embeds}, but "${embeddedModel}" is a variant of "${refusal.baseModel}" and is stored with it. To refer to its documents, relate "${model}" to "${refusal.baseModel}" with { from, to }. To store its data inside "${model}", use a value object, or a separate model with owner: '${model}'.`,
        { meta: { ...meta, embeddedModel, reason: 'embedded-model-is-variant' } },
      );
  }
}
