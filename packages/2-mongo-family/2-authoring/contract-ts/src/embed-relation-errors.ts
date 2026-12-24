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
      | 'embedRelationOnVariant';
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
    return `belongs to model "${owner}", and a model is stored in one place only. If only "${model}" embeds it, set owner: '${model}'. Otherwise declare a separate model with owner: '${model}', or use a value object, which several models can hold.`;
  }
  return `does not say which model it belongs to. Add owner: '${model}' to model "${embeddedModel}". If several models hold this data, use a value object instead.`;
}

function variantWaysOut(
  refusal: Extract<BuildRefusal, { kind: 'embedRelationOnVariant' }>,
): string {
  const { embeddedModel, baseModel, canMoveToBase, referTo, storedName } = refusal;
  const { model } = refusal.key;
  const sentences: string[] = [];
  if (referTo !== undefined) {
    sentences.push(
      `To refer to documents of "${referTo}", relate "${model}" to "${referTo}" with { from, to }.`,
    );
  }
  if (canMoveToBase) {
    sentences.push(
      `If every document of "${baseModel}" may hold the data, move the relation to "${baseModel}" and set owner: '${baseModel}' on model "${embeddedModel}". Otherwise replace it with a value object field on "${model}".`,
      `Either way, use a name that "${baseModel}" does not use.`,
    );
  } else {
    sentences.push(
      `To store the data inside "${model}", replace the relation with a value object field, under a name that "${baseModel}" does not use.`,
    );
  }
  if (storedName !== undefined) {
    const field = `.mongo({ field: '${storedName}' })`;
    sentences.push(
      `If documents already hold the data, keep its stored name "${storedName}": ${canMoveToBase ? `a relation takes it in storageRelations, a field with ${field}` : `give the field ${field}`}.`,
    );
  }
  return sentences.join(' ');
}

/** The error `defineContract` throws for an embed relation the builder refuses. */
export function embedRelationError(refusal: EmbedRelationRefusal): StructuredError {
  const { model, relation } = refusal.key;
  const meta = { modelName: model, relationName: relation };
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
        `${embeds}${embeddedModel === model ? ' in itself' : `, but "${model}" is itself stored inside "${embeddedModel}"`}. A model cannot be stored inside its own documents. To refer to other documents, ${refusal.collection === undefined ? `store "${embeddedModel}" in a collection and ` : ''}give the relation { from, to }. To nest data inside one document, use a value object, which may contain itself.`,
        { meta: { ...meta, embeddedModel, reason: 'embedded-model-contains-itself' } },
      );
    case 'embeddedModelIsVariant':
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `${embeds}, but "${embeddedModel}" is a variant of "${refusal.baseModel}" and is stored with it. To refer to its documents, relate "${model}" to "${refusal.baseModel}" with { from, to }. To store its data inside "${model}", use a value object, or a separate model with owner: '${model}'.`,
        { meta: { ...meta, embeddedModel, reason: 'embedded-model-is-variant' } },
      );
    case 'embedRelationOnVariant':
      return contractError(
        'CONTRACT.RELATION_INVALID',
        `${embeds}, but "${model}" is a variant of "${refusal.baseModel}", and Prisma reads and writes only the embedded models of the base. ${variantWaysOut(refusal)}`,
        { meta: { ...meta, embeddedModel, reason: 'embed-relation-on-variant' } },
      );
  }
}
