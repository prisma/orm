import type { ContractDefinition, ModelNode, ViewModelNode } from './contract-definition';
import { contractError } from './contract-errors';
import {
  type ReferenceOwner,
  referenceOwnerMeta,
  referenceOwnerSubject,
} from './declaration-sites';
import { namespaceIdOrDefault } from './namespace-id';

/** A model as a relation sees it: stored in a table, or read from a view. */
export type TableOrViewModelNode = ModelNode | ViewModelNode;

export function isViewModelNode(model: TableOrViewModelNode): model is ViewModelNode {
  return 'viewName' in model;
}

/** The table or view a model names. */
export function sourceNameOf(model: TableOrViewModelNode): string {
  return isViewModelNode(model) ? model.viewName : model.tableName;
}

export function assertKnownTargetModel(
  modelsByName: ReadonlyMap<string, TableOrViewModelNode>,
  modelsByCoordinate: ReadonlyMap<string, TableOrViewModelNode>,
  owner: ReferenceOwner,
  targetModelName: string,
  targetNamespaceId: string | undefined,
  context: string,
): TableOrViewModelNode {
  const targetModel =
    targetNamespaceId !== undefined && targetNamespaceId.length > 0
      ? modelsByCoordinate.get(`${targetNamespaceId}:${targetModelName}`)
      : modelsByName.get(targetModelName);
  if (!targetModel) {
    const qualified =
      targetNamespaceId !== undefined && targetNamespaceId.length > 0
        ? `${targetNamespaceId}.${targetModelName}`
        : targetModelName;
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `${context} on ${referenceOwnerSubject(owner)} references unknown model "${qualified}"`,
      { meta: { ...referenceOwnerMeta(owner), targetModel: qualified, context } },
    );
  }
  return targetModel;
}

export function assertTargetTableMatches(
  owner: ReferenceOwner,
  targetModel: TableOrViewModelNode,
  referencedTableName: string,
  context: string,
): void {
  const mappedTable = sourceNameOf(targetModel);
  if (mappedTable !== referencedTableName) {
    throw contractError(
      'CONTRACT.TABLE_MISMATCH',
      `${context} on ${referenceOwnerSubject(owner)} references table "${referencedTableName}" but model "${targetModel.modelName}" maps to "${mappedTable}"`,
      {
        meta: {
          ...referenceOwnerMeta(owner),
          referencedTable: referencedTableName,
          mappedTable,
          context,
        },
      },
    );
  }
}

/** The definition's models, indexed for resolving the references one model makes to another. */
export interface ModelLookups {
  readonly defaultNamespaceId: string;
  readonly modelsByName: ReadonlyMap<string, TableOrViewModelNode>;
  readonly modelsByCoordinate: ReadonlyMap<string, TableOrViewModelNode>;
  readonly tableNamespaceByName: ReadonlyMap<string, string>;
}

export function modelNamespaceId(
  model: Pick<TableOrViewModelNode, 'namespaceId'>,
  defaultNamespaceId: string,
): string {
  return namespaceIdOrDefault(model.namespaceId, defaultNamespaceId);
}

export function modelLookupsOf(definition: ContractDefinition): ModelLookups {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const models = [...definition.models, ...(definition.viewModels ?? [])];
  return {
    defaultNamespaceId,
    modelsByName: new Map(models.map((m) => [m.modelName, m])),
    modelsByCoordinate: new Map(
      models.map((m) => [`${modelNamespaceId(m, defaultNamespaceId)}:${m.modelName}`, m]),
    ),
    tableNamespaceByName: new Map(
      definition.models.map((m) => [m.tableName, modelNamespaceId(m, defaultNamespaceId)]),
    ),
  };
}
