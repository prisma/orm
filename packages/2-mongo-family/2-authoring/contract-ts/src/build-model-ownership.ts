import type { BuildRefusal, RelationKey } from './build-refusals';
import type { ModelNode, RelationNode } from './contract-definition';

type ModelsByName = ReadonlyMap<string, ModelNode>;

function isStoredInside(modelName: string, container: string, modelsByName: ModelsByName): boolean {
  const seen = new Set<string>();
  let name: string | undefined = modelName;
  while (name !== undefined && !seen.has(name)) {
    if (name === container) return true;
    seen.add(name);
    name = modelsByName.get(name)?.owner;
  }
  return false;
}

function embedRefusal(
  model: ModelNode,
  target: ModelNode,
  key: RelationKey,
  modelsByName: ModelsByName,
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
  if (isStoredInside(model.modelName, embeddedModel, modelsByName)) {
    return { kind: 'embeddedModelContainsItself', key, embeddedModel };
  }
  if (target.collection !== undefined) {
    return target.owner === undefined
      ? { kind: 'embeddedModelHasCollection', key, embeddedModel, collection: target.collection }
      : undefined;
  }
  return target.owner === model.modelName
    ? undefined
    : { kind: 'embeddedModelNotOwned', key, embeddedModel, owner: target.owner };
}

function relationRefusal(
  model: ModelNode,
  relation: RelationNode,
  modelsByName: ModelsByName,
): BuildRefusal | undefined {
  const { relationName, toModel } = relation;
  const key: RelationKey = { kind: 'relation', model: model.modelName, relation: relationName };
  const target = modelsByName.get(toModel);
  if (relation.on !== undefined) {
    return target?.owner === undefined ||
      target.collection !== undefined ||
      target.base !== undefined
      ? undefined
      : { kind: 'referenceToOwnedModel', key, targetModel: toModel, owner: target.owner };
  }
  if (model.base !== undefined) {
    return {
      kind: 'embedRelationOnVariant',
      key,
      embeddedModel: toModel,
      baseModel: model.base.model,
    };
  }
  return target === undefined || target.discriminator !== undefined
    ? undefined
    : embedRefusal(model, target, key, modelsByName);
}

function modelRefusal(model: ModelNode): BuildRefusal | undefined {
  const { modelName, owner, collection, base } = model;
  if (owner === undefined) return undefined;
  const key = { kind: 'model', model: modelName } as const;
  if (base !== undefined) return { kind: 'ownerOnVariant', key, owner, baseModel: base.model };
  return collection === undefined
    ? undefined
    : { kind: 'ownedModelWithCollection', key, owner, collection };
}

/**
 * Refuses each model and relation that would store a model in more than one place, or inside itself: a model is stored in its own collection or inside its owner, so the models embedded below a root form a tree. Also refuses every embed relation of a variant. An embed relation to a model with a discriminator is left to `mongoContractRefusalsOf`.
 */
export function checkModelOwnership(models: readonly ModelNode[], refusals: BuildRefusal[]): void {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  refusals.push(
    ...models
      .flatMap((model) =>
        (model.relations ?? []).map((relation) => relationRefusal(model, relation, modelsByName)),
      )
      .concat(models.map(modelRefusal))
      .filter((refusal) => refusal !== undefined),
  );
}
