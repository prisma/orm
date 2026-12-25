import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  addressedModel,
  addressedName,
  assertRelationInThisSpace,
  type ResolvedRelation,
  type ResolvedThrough,
  resolveModelRelations,
} from './collection-contract';
import { ormError } from './orm-errors';
import {
  createRelationMutator,
  isRelationMutationCallback,
  isRelationMutationDescriptor,
  type RelationCollection,
} from './relation-mutator';
import type { MutationCreateInput, MutationUpdateInput, RelationMutation } from './types';
import { assertRelationIsWritten } from './write-guards';

export interface JunctionRelation extends ResolvedRelation {
  readonly through: ResolvedThrough;
}

export function hasThrough(relation: ResolvedRelation): relation is JunctionRelation {
  return relation.through !== undefined;
}

export interface ParsedRelationMutation {
  readonly name: string;
  readonly relation: ResolvedRelation;
  readonly mutations: readonly RelationMutation<Contract<SqlStorage>, string>[];
  readonly relatedCollection: RelatedCollection;
}

export interface ParsedMutationInput {
  readonly scalarData: Record<string, unknown>;
  readonly relationMutations: readonly ParsedRelationMutation[];
  /** The mutations of the own relations of the variant the input is for, whose keys are on the variant's own table when it has one. */
  readonly variantRelationMutations: readonly ParsedRelationMutation[];
}

export type RelatedCollection = (
  relation: ResolvedRelation,
) => RelationCollection<Contract<SqlStorage>, string>;

/** Splits a create or update input for the model, or for its variant `variantValue`, into the values of its fields and the mutations of its relations. */
export function parseMutationInput(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  input:
    | MutationCreateInput<Contract<SqlStorage>, string>
    | MutationUpdateInput<Contract<SqlStorage>, string>,
  relatedCollection: RelatedCollection,
  variantValue?: string | undefined,
): ParsedMutationInput {
  const messageName = addressedName(contract, namespaceId, modelName, variantValue);
  const ofModel = parseModelInput(
    contract,
    namespaceId,
    modelName,
    messageName,
    input,
    relatedCollection,
  );
  if (variantValue === undefined) {
    return { ...ofModel, variantRelationMutations: [] };
  }
  const ofVariant = parseModelInput(
    contract,
    ...addressedModel(contract, namespaceId, modelName, variantValue),
    messageName,
    ofModel.scalarData,
    relatedCollection,
  );
  return {
    scalarData: ofVariant.scalarData,
    relationMutations: ofModel.relationMutations,
    variantRelationMutations: ofVariant.relationMutations,
  };
}

function parseModelInput(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  messageName: string,
  input: Readonly<Record<string, unknown>>,
  relatedCollection: RelatedCollection,
): Pick<ParsedMutationInput, 'scalarData' | 'relationMutations'> {
  const scalarData: Record<string, unknown> = {};
  const relations = resolveModelRelations(contract, namespaceId, modelName);

  const relationMutations: ParsedRelationMutation[] = [];

  for (const [fieldName, value] of Object.entries(input)) {
    const relation = Object.hasOwn(relations, fieldName) ? relations[fieldName] : undefined;
    if (relation === undefined) {
      scalarData[fieldName] = value;
      continue;
    }
    if (value === undefined) {
      continue;
    }
    assertRelationInThisSpace(messageName, fieldName, relation);
    assertRelationIsWritten(contract, messageName, fieldName, relation);

    if (!isRelationMutationCallback(value)) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `Relation field "${fieldName}" on model "${messageName}" expects a mutator callback`,
        { meta: { relation: fieldName, model: messageName, problem: 'missing-callback' } },
      );
    }

    const result: unknown = value(
      createRelationMutator<Contract<SqlStorage>, string>(relatedCollection(relation)),
    );
    const elements: readonly unknown[] = Array.isArray(result) ? result : [result];
    const mutations = elements.map((element, index) => {
      const at = Array.isArray(result) ? index : undefined;
      if (Array.isArray(element) || !isRelationMutationDescriptor(element)) {
        throw invalidRelationField(fieldName, messageName, Array.isArray(element), at);
      }
      return element;
    });
    if (
      mutations.length > 1 &&
      (relation.cardinality === 'N:1' || relation.cardinality === '1:1')
    ) {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `Relation "${fieldName}" on model "${messageName}" is a to-one relation and takes one operation, not ${mutations.length}`,
        {
          meta: {
            relation: fieldName,
            model: messageName,
            reason: 'to-one-relation',
            operations: mutations.length,
          },
        },
      );
    }
    if (mutations.length > 0) {
      relationMutations.push({ name: fieldName, relation, mutations, relatedCollection });
    }
  }

  return {
    scalarData,
    relationMutations,
  };
}

function invalidRelationField(
  fieldName: string,
  modelName: string,
  nested: boolean,
  index: number | undefined,
) {
  const at = index === undefined ? '' : ` at index ${index}`;
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `Relation field "${fieldName}" on model "${modelName}" ${nested ? `returned a nested array${at}; return one flat array of mutations` : `returned an invalid mutation descriptor${at}`}`,
    {
      meta: {
        relation: fieldName,
        model: modelName,
        problem: nested ? 'nested-array' : 'invalid-descriptor',
        ...ifDefined('index', index),
      },
    },
  );
}

export interface JunctionRelationMutation extends ParsedRelationMutation {
  readonly relation: JunctionRelation;
}

export function partitionByOwnership(relationMutations: readonly ParsedRelationMutation[]): {
  parentOwned: ParsedRelationMutation[];
  childOwned: ParsedRelationMutation[];
  junctionOwned: JunctionRelationMutation[];
} {
  const parentOwned: ParsedRelationMutation[] = [];
  const childOwned: ParsedRelationMutation[] = [];
  const junctionOwned: JunctionRelationMutation[] = [];

  for (const relationMutation of relationMutations) {
    if (hasThrough(relationMutation.relation)) {
      junctionOwned.push({ ...relationMutation, relation: relationMutation.relation });
      continue;
    }

    if (relationMutation.relation.cardinality === 'N:1') {
      parentOwned.push(relationMutation);
      continue;
    }

    childOwned.push(relationMutation);
  }

  return {
    parentOwned,
    childOwned,
    junctionOwned,
  };
}

export function assertJunctionPayloadWritable({
  name,
  relation,
  mutations,
}: JunctionRelationMutation): void {
  const { through } = relation;
  const mutation = mutations.find(({ kind }) => kind === 'create' || kind === 'connect');
  if (mutation === undefined || through.requiredPayloadColumns.length === 0) {
    return;
  }

  const cols = through.requiredPayloadColumns.map((c) => `\`${c}\``).join(', ');
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `Cannot \`${mutation.kind}\` on relation \`${name}\`: its junction \`${through.table}\` has required column(s) ${cols} the relation API can't populate. Write the \`${through.table}\` junction directly or use the SQL builder.`,
    {
      meta: {
        kind: mutation.kind,
        relation: name,
        reason: 'junction-required-columns',
        junction: through.table,
      },
    },
  );
}

function assertJunctionMetadataLength(
  name: string,
  throughColumnName: string,
  throughColumns: readonly string[],
  pairedColumnName: string,
  pairedColumns: readonly string[],
): void {
  if (throughColumns.length === pairedColumns.length) {
    return;
  }

  throw new InvariantError(
    `Relation "${name}" has invalid junction metadata: ${throughColumnName} has ${throughColumns.length} column(s), but ${pairedColumnName} has ${pairedColumns.length}`,
  );
}

export function assertJunctionMetadataShape({ name, relation }: JunctionRelationMutation): void {
  assertJunctionMetadataLength(
    name,
    'parentColumns',
    relation.through.parentColumns,
    'localColumns',
    relation.on.localFields,
  );
  assertJunctionMetadataLength(
    name,
    'childColumns',
    relation.through.childColumns,
    'targetColumns',
    relation.through.targetColumns,
  );
}
