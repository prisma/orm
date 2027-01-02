import { defaultIndexNameOf } from './build-collections';
import type { ContractDefinition, IndexNode } from './contract-definition';
import { type IndexPathScope, indexPathScopeOf } from './index-paths';

function namedIndex(index: IndexNode, modelName: string, scope: IndexPathScope): IndexNode {
  if (index.options?.name !== undefined) return index;
  const name = defaultIndexNameOf(index, modelName, scope);
  return { ...index, options: { ...index.options, name } };
}

/**
 * Names each index the definition writes without a name as MongoDB names an index created without one: its stored keys and directions, such as `email_1` or `addr.city_1`. The Prisma 8 authoring sources call it before `mergeRedundantIndexes` and the builder. Two indexes of one collection that get one name are left for the builder to refuse.
 */
export function nameIndexes(definition: ContractDefinition): ContractDefinition {
  const scope = indexPathScopeOf(definition.models, definition.valueObjects);
  return {
    ...definition,
    models: definition.models.map((model) =>
      model.indexes === undefined
        ? model
        : {
            ...model,
            indexes: model.indexes.map((index) => namedIndex(index, model.modelName, scope)),
          },
    ),
  };
}
