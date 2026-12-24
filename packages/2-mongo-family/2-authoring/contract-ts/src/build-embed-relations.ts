import type { BuildRefusal, RelationKey } from './build-refusals';
import type { EmbedRelationNode, ModelNode, RelationNode } from './contract-definition';
import { ownEntry } from './own-keys';

function isEmbedRelationNode(relation: RelationNode): relation is EmbedRelationNode {
  return relation.on === undefined;
}

function embedStoredNameOf(model: ModelNode, relationName: string): string {
  return ownEntry(model.storageRelations ?? {}, relationName)?.field ?? relationName;
}

function isStoredInside(
  modelName: string,
  container: string,
  modelsByName: ReadonlyMap<string, ModelNode>,
): boolean {
  const seen = new Set<string>();
  let name: string | undefined = modelName;
  while (name !== undefined && !seen.has(name)) {
    if (name === container) return true;
    seen.add(name);
    name = modelsByName.get(name)?.owner;
  }
  return false;
}

function variantRefusal(
  model: ModelNode,
  baseModel: string,
  relation: EmbedRelationNode,
  key: RelationKey,
  modelsByName: ReadonlyMap<string, ModelNode>,
): BuildRefusal {
  const { relationName, toModel } = relation;
  const target = modelsByName.get(toModel);
  const hasOwnDocuments = target?.base !== undefined || target?.collection !== undefined;
  const ownedElsewhere =
    target?.owner !== undefined && target.owner !== model.modelName && target.owner !== baseModel;
  const baseRelations = modelsByName.get(baseModel)?.relations ?? [];
  return {
    kind: 'embedRelationOnVariant',
    key,
    embeddedModel: toModel,
    baseModel,
    canMoveToBase:
      target !== undefined &&
      toModel !== baseModel &&
      !hasOwnDocuments &&
      !ownedElsewhere &&
      target.discriminator === undefined,
    referTo: hasOwnDocuments ? (target?.base?.model ?? toModel) : undefined,
    storedName: baseRelations.some((candidate) => candidate.relationName === relationName)
      ? undefined
      : embedStoredNameOf(model, relationName),
  };
}

function targetRefusal(
  model: ModelNode,
  target: ModelNode,
  key: RelationKey,
  modelsByName: ReadonlyMap<string, ModelNode>,
): BuildRefusal | undefined {
  const embeddedModel = target.modelName;
  if (target.base !== undefined) {
    return {
      kind: 'embeddedModelIsVariant',
      key,
      embeddedModel,
      baseModel: target.base.model,
    };
  }
  if (embeddedModel === model.modelName) {
    return {
      kind: 'embeddedModelContainsItself',
      key,
      embeddedModel,
      collection: target.collection,
    };
  }
  if (target.collection !== undefined || target.owner !== model.modelName) {
    return {
      kind: 'embeddedModelNotOwned',
      key,
      embeddedModel,
      owner: target.owner,
      collection: target.collection,
    };
  }
  return isStoredInside(model.modelName, embeddedModel, modelsByName)
    ? { kind: 'embeddedModelContainsItself', key, embeddedModel, collection: undefined }
    : undefined;
}

/**
 * Refuses each embed relation that would store a model in more than one place, or inside itself: an embedded model belongs to the model that embeds it, so the models embedded below a root form a tree. Also refuses every embed relation of a variant. A target with a discriminator is left to `mongoContractRefusalsOf`.
 */
export function checkEmbedRelations(models: readonly ModelNode[], refusals: BuildRefusal[]): void {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  for (const model of models) {
    for (const relation of (model.relations ?? []).filter(isEmbedRelationNode)) {
      const { relationName } = relation;
      const key: RelationKey = { kind: 'relation', model: model.modelName, relation: relationName };
      if (model.base !== undefined) {
        refusals.push(variantRefusal(model, model.base.model, relation, key, modelsByName));
        continue;
      }
      const target = modelsByName.get(relation.toModel);
      if (target === undefined || target.discriminator !== undefined) continue;
      const refusal = targetRefusal(model, target, key, modelsByName);
      if (refusal !== undefined) refusals.push(refusal);
    }
  }
}
