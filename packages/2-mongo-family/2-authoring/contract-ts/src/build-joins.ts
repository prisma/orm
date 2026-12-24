import type { TypeLookups } from '@internal/framework-components/codec';
import { joinTypeMismatchOf } from '@internal/mongo-contract';
import type { BuildRefusal, JoinedFieldName, RelationJoinProblem } from './build-refusals';
import type { FieldNode, ModelNode, ReferenceRelationNode } from './contract-definition';

interface JoinedField {
  readonly name: JoinedFieldName;
  readonly node: FieldNode;
}

/** The field a relation joins on, the model's own or its base's; undefined when neither declares it. */
function joinedFieldOf(
  models: readonly ModelNode[],
  modelName: string,
  fieldName: string,
): JoinedField | undefined {
  const model = models.find((candidate) => candidate.modelName === modelName);
  const base = models.find((candidate) => candidate.modelName === model?.base?.model);
  const node = [...(model?.fields ?? []), ...(base?.fields ?? [])].find(
    (field) => field.fieldName === fieldName,
  );
  return node && { name: { model: modelName, field: fieldName }, node };
}

function joinProblemOf(
  model: ModelNode,
  relation: ReferenceRelationNode,
  models: readonly ModelNode[],
  lookups: TypeLookups,
): RelationJoinProblem | undefined {
  const { localFields, targetFields } = relation.on;
  const locals = localFields.map((name) => joinedFieldOf(models, model.modelName, name));
  const targets = targetFields.map((name) => joinedFieldOf(models, relation.toModel, name));
  const list = [...locals, ...targets].find((field) => field?.node.many);
  if (list !== undefined && relation.cardinality !== '1:N') {
    return { kind: 'toOneOverList', list: list.name };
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
