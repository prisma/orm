import type { BuildRefusal, RelationKey } from './build-refusals';
import type { ContractDefinition, ModelNode, RelationNode } from './contract-definition';

type ModelsByName = ReadonlyMap<string, ModelNode>;

function embeds(owner: ModelNode, modelName: string): boolean {
  return (owner.relations ?? []).some(
    (relation) => relation.on === undefined && relation.toModel === modelName,
  );
}

/** Follows an owner only when it embeds the model, so an owner named on the wrong model is not taken for a ring. */
function isStoredInside(modelName: string, container: string, modelsByName: ModelsByName): boolean {
  const seen = new Set<string>();
  let name: string | undefined = modelName;
  while (name !== undefined && !seen.has(name)) {
    if (name === container) return true;
    seen.add(name);
    const owner: ModelNode | undefined = modelsByName.get(modelsByName.get(name)?.owner ?? '');
    name = owner !== undefined && embeds(owner, name) ? owner.modelName : undefined;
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
  if (target.collection !== undefined && target.owner === undefined) {
    return {
      kind: 'embeddedModelHasCollection',
      key,
      embeddedModel,
      collection: target.collection,
    };
  }
  if (isStoredInside(model.modelName, embeddedModel, modelsByName)) {
    return { kind: 'embeddedModelContainsItself', key, embeddedModel };
  }
  return target.collection !== undefined || target.owner === model.modelName
    ? undefined
    : { kind: 'embeddedModelNotOwned', key, embeddedModel, owner: target.owner };
}

/** The base and owner of a model no collection holds. Undefined for a model with a collection, and for a variant whose base does not exist or is a variant itself, which `decidePolymorphism` refuses. */
function withoutCollection(
  model: ModelNode | undefined,
  modelsByName: ModelsByName,
): { readonly baseModel: string | undefined; readonly owner: string | undefined } | undefined {
  if (model === undefined || model.collection !== undefined) return undefined;
  if (model.base === undefined) return { baseModel: undefined, owner: model.owner };
  const base = modelsByName.get(model.base.model);
  return base === undefined || base.base !== undefined
    ? undefined
    : { baseModel: base.modelName, owner: base.owner };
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
    const missing = withoutCollection(target, modelsByName);
    return (
      missing && {
        kind: 'referenceToModelWithoutCollection',
        key,
        targetModel: toModel,
        ...missing,
      }
    );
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
    : { kind: 'ownedModelHasCollection', key, owner, collection };
}

function rootRefusal(
  root: string,
  modelName: string,
  modelsByName: ModelsByName,
): BuildRefusal | undefined {
  const missing = withoutCollection(modelsByName.get(modelName), modelsByName);
  return (
    missing && {
      kind: 'rootWithoutCollection',
      key: { kind: 'model', model: modelName },
      root,
      ...missing,
    }
  );
}

/**
 * Refuses each model, relation and root that would store a model in more than one place, inside itself, or in a collection the contract does not have: a model is stored in its own collection or inside its owner, so the models embedded below a root form a tree. Also refuses every embed relation of a variant. An embed relation to a model with a discriminator is left to `mongoContractRefusalsOf`.
 */
export function checkModelOwnership(
  definition: Pick<ContractDefinition, 'models' | 'roots'>,
  refusals: BuildRefusal[],
): void {
  const { models, roots = {} } = definition;
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  const relationRefusals = models.flatMap((model) =>
    (model.relations ?? []).map((relation) => relationRefusal(model, relation, modelsByName)),
  );
  const rootRefusals = Object.entries(roots).map(([root, modelName]) =>
    rootRefusal(root, modelName, modelsByName),
  );
  refusals.push(
    ...[...relationRefusals, ...models.map(modelRefusal), ...rootRefusals].filter(
      (refusal) => refusal !== undefined,
    ),
  );
}
