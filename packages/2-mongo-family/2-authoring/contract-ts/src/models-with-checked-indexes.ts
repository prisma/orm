import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type { PolymorphicIndexScope } from '@internal/mongo-contract';
import { type CheckedIndex, checkModelIndexes, resolveVariantScope } from './build-collections';
import { buildEnums } from './build-enums';
import { decidePolymorphism, inheritVariantCollections } from './build-polymorphism';
import type { BuildRefusal } from './build-refusals';
import type { ContractDefinition, ModelNode } from './contract-definition';

/** A model stored in a collection, with what the builder will make of each of its indexes. */
export interface ModelWithCheckedIndexes {
  readonly model: ModelNode;
  readonly collection: string;
  /** The condition a variant's own indexes get; undefined for a model that is not a variant, or whose variant the builder refuses. */
  readonly variantScope: PolymorphicIndexScope | undefined;
  readonly indexes: readonly CheckedIndex[];
}

/** Each model stored in a collection, in the order of the definition, for the steps that change a definition's indexes before the builder. What the builder refuses is left for it to refuse. */
export function modelsWithCheckedIndexes(
  definition: ContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): readonly ModelWithCheckedIndexes[] {
  const refusalsLeftToTheBuilder: BuildRefusal[] = [];
  const models = inheritVariantCollections(definition.models, refusalsLeftToTheBuilder);
  const variantValues = decidePolymorphism({
    models,
    enums: buildEnums(definition, codecLookup, refusalsLeftToTheBuilder),
    codecLookup,
    dataTypes,
    refusals: refusalsLeftToTheBuilder,
  });
  const modelsByName = new Map(models.map((model) => [model.modelName, model]));
  return models.flatMap((model) =>
    model.collection
      ? [
          {
            model,
            collection: model.collection,
            variantScope: resolveVariantScope(model, modelsByName, variantValues),
            indexes: checkModelIndexes(model, modelsByName, variantValues),
          },
        ]
      : [],
  );
}
