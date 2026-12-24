import type { TypeLookups } from '@internal/framework-components/codec';
import { joinTypeMismatchOf } from '@internal/mongo-contract';
import type { BuildRefusal, JoinedFieldName, RelationJoinProblem } from './build-refusals';
import type { FieldNode, ModelNode, ReferenceRelationNode } from './contract-definition';

interface JoinedField {
  readonly name: JoinedFieldName;
  readonly node: FieldNode;
}

function modelNamed(models: readonly ModelNode[], name: string | undefined): ModelNode | undefined {
  return models.find(({ modelName }) => modelName === name);
}

function fieldNamed(model: ModelNode | undefined, name: string): FieldNode | undefined {
  return model?.fields.find(({ fieldName }) => fieldName === name);
}

/** The base that declares `fieldName` when the model does not declare it itself. */
export function baseDeclaring(
  models: readonly ModelNode[],
  modelName: string,
  fieldName: string,
): string | undefined {
  const model = modelNamed(models, modelName);
  if (fieldNamed(model, fieldName) !== undefined) return undefined;
  const base = modelNamed(models, model?.base?.model);
  return fieldNamed(base, fieldName) === undefined ? undefined : base?.modelName;
}

function joinProblemOf(
  model: ModelNode,
  relation: ReferenceRelationNode,
  models: readonly ModelNode[],
  lookups: TypeLookups,
): RelationJoinProblem | undefined {
  const { localFields, targetFields } = relation.on;
  const joined = [
    ...localFields.map((field) => ({ model: model.modelName, field })),
    ...targetFields.map((field) => ({ model: relation.toModel, field })),
  ];
  for (const field of joined) {
    const baseModel = baseDeclaring(models, field.model, field.field);
    if (baseModel !== undefined) return { kind: 'inheritedField', field, baseModel };
  }
  const fields = joined.map((name): JoinedField | undefined => {
    const node = fieldNamed(modelNamed(models, name.model), name.field);
    return node && { name, node };
  });
  const locals = fields.slice(0, localFields.length);
  const targets = fields.slice(localFields.length);
  const list = fields.find((field) => field?.node.many);
  if (list !== undefined && relation.cardinality !== '1:N') {
    return {
      kind: 'toOneOverList',
      list: list.name,
      listSide: locals.includes(list) ? 'local' : 'target',
    };
  }
  if (list !== undefined && Math.max(localFields.length, targetFields.length) > 1) {
    return { kind: 'listBesideOtherField', list: list.name };
  }
  for (const [position, local] of locals.entries()) {
    const target = targets[position];
    if (local === undefined || target === undefined) continue;
    if (local.node.many && target.node.many) {
      return { kind: 'twoLists', local: local.name, target: target.name };
    }
    const mismatch = joinTypeMismatchOf(local.node, target.node, lookups);
    if (mismatch !== undefined) {
      return { kind: 'typesNeverEqual', local: local.name, target: target.name, ...mismatch };
    }
    const other = local.node.many ? target : local;
    if (list !== undefined && other.node.nullable) {
      return { kind: 'optionalBesideList', list: list.name, optional: other.name };
    }
  }
  return undefined;
}

/** Refuses each relation whose join cannot load the documents the relation promises. */
export function checkJoins(input: {
  readonly models: readonly ModelNode[];
  readonly lookups: TypeLookups;
  readonly refusals: BuildRefusal[];
}): void {
  for (const model of input.models) {
    for (const relation of model.relations ?? []) {
      if (relation.on === undefined) continue;
      const problem = joinProblemOf(model, relation, input.models, input.lookups);
      if (problem === undefined) continue;
      input.refusals.push({
        kind: 'relationJoin',
        key: { kind: 'relation', model: model.modelName, relation: relation.relationName },
        problem,
      });
    }
  }
}
