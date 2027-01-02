import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import {
  addRelationIndexes,
  type RelationIndexChoices,
  type RelationIndexRefusal,
  relationIndexChoiceKey,
} from './add-relation-indexes';
import type {
  AuthoredContractDefinition,
  AuthoredRelationNode,
  ContractDefinition,
  RelationNode,
} from './contract-definition';
import { mergeRedundantIndexes, type RemovedIndex } from './merge-redundant-indexes';
import { nameIndexes } from './name-indexes';

/** The definition to pass to the builder, and what the caller needs to report refusals at the right place in the schema. */
export interface PreparedIndexes {
  readonly definition: ContractDefinition;
  /** The relations whose index cannot be added. The source refuses the schema when there is one. */
  readonly relationIndexRefusals: readonly RelationIndexRefusal[];
  /** The written indexes the definition no longer has. The builder counts an index's position without them. */
  readonly removedIndexes: readonly RemovedIndex[];
}

function withoutIndexChoice(relation: AuthoredRelationNode): RelationNode {
  if (relation.on === undefined) return relation;
  const { index: _, ...rest } = relation;
  return rest;
}

function indexChoicesOf(definition: AuthoredContractDefinition): RelationIndexChoices {
  return new Map(
    definition.models.flatMap(({ modelName, relations = [] }) =>
      relations.flatMap((relation): [string, boolean][] =>
        relation.on === undefined || relation.index === undefined
          ? []
          : [[relationIndexChoiceKey(modelName, relation.relationName), relation.index]],
      ),
    ),
  );
}

/**
 * Settles the indexes of a definition a Prisma 8 source wrote, before the builder: names each index written without a name after its stored keys, such as `email_1`; gives each relation that needs one an index; and removes the indexes another one makes unnecessary. Every source of a Prisma 8 schema calls this, so that one schema gives one contract in every language. A source that describes a database as it is, such as the Prisma 6 reader, must not: it names its indexes itself and passes its definition to the builder.
 */
export function prepareIndexes(
  authored: AuthoredContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): PreparedIndexes {
  const withoutChoices: ContractDefinition = {
    ...authored,
    models: authored.models.map(({ relations, ...model }) =>
      relations === undefined ? model : { ...model, relations: relations.map(withoutIndexChoice) },
    ),
  };
  const indexed = addRelationIndexes(
    nameIndexes(withoutChoices),
    indexChoicesOf(authored),
    codecLookup,
    dataTypes,
  );
  const merged = mergeRedundantIndexes(indexed.definition, codecLookup, dataTypes);
  return {
    definition: merged.definition,
    relationIndexRefusals: indexed.refusals,
    removedIndexes: merged.removedIndexes,
  };
}
