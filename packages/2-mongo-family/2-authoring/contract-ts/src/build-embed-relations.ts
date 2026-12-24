import { storedNameOf } from './build-models';
import type { BuildRefusal, RelationKey } from './build-refusals';
import type { EmbedRelationNode, ModelNode, RelationNode } from './contract-definition';
import { ownEntry } from './own-keys';

type BaseMember = Extract<BuildRefusal, { kind: 'embedRelationSharedWithBase' }>['baseMember'];

function isEmbedRelationNode(relation: RelationNode): relation is EmbedRelationNode {
  return relation.on === undefined;
}

function embedStoredNameOf(model: ModelNode, relationName: string): string {
  return ownEntry(model.storageRelations ?? {}, relationName)?.field ?? relationName;
}

/** The field or relation of `base` that leaves no room in a variant's documents for an embed relation named `relationName` and stored as `storedName`. */
function clashingBaseMember(
  base: ModelNode,
  relationName: string,
  storedName: string,
): BaseMember | undefined {
  const relations = base.relations ?? [];
  if (relations.some((relation) => relation.relationName === relationName)) {
    return { kind: 'relation', name: relationName };
  }
  const embed = relations.find(
    (relation) =>
      isEmbedRelationNode(relation) &&
      embedStoredNameOf(base, relation.relationName) === storedName,
  );
  if (embed !== undefined) return { kind: 'relation', name: embed.relationName };
  const field = base.fields.find((candidate) => storedNameOf(candidate) === storedName);
  return field === undefined ? undefined : { kind: 'field', name: field.fieldName };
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
    return { kind: 'embeddedModelContainsItself', key, embeddedModel };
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
    ? { kind: 'embeddedModelContainsItself', key, embeddedModel }
    : undefined;
}

/**
 * Refuses each embed relation that would store a model in more than one place, or inside itself: an embedded model belongs to the model that embeds it, so the models embedded below a root form a tree. Also refuses a variant's embed relation that clashes with its base. A target with a discriminator is left to `mongoContractRefusalsOf`.
 */
export function checkEmbedRelations(models: readonly ModelNode[], refusals: BuildRefusal[]): void {
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  for (const model of models) {
    const base = model.base === undefined ? undefined : modelsByName.get(model.base.model);
    for (const relation of (model.relations ?? []).filter(isEmbedRelationNode)) {
      const { relationName } = relation;
      const key: RelationKey = { kind: 'relation', model: model.modelName, relation: relationName };
      const storedName = embedStoredNameOf(model, relationName);
      const baseMember =
        base === undefined ? undefined : clashingBaseMember(base, relationName, storedName);
      if (base !== undefined && baseMember !== undefined) {
        refusals.push({
          kind: 'embedRelationSharedWithBase',
          key,
          storedName,
          baseModel: base.modelName,
          baseMember,
        });
        continue;
      }
      const target = modelsByName.get(relation.toModel);
      if (target === undefined || target.discriminator !== undefined) continue;
      const refusal = targetRefusal(model, target, key, modelsByName);
      if (refusal !== undefined) refusals.push(refusal);
    }
  }
}
