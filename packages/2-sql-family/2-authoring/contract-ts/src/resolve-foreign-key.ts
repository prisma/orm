import { asNamespaceId } from '@internal/contract/types';
import type { ForeignKeyDefaultsState } from '@internal/contract-authoring';
import type { ForeignKeyAuthoringInput } from '@internal/sql-contract/family-wiring';
import { applyFkDefaults } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import type { ForeignKeyNode } from './contract-definition';
import { contractError } from './contract-errors';
import {
  type ReferenceOwner,
  referenceOwnerMeta,
  referenceOwnerSubject,
} from './declaration-sites';
import {
  assertKnownTargetModel,
  assertTargetTableMatches,
  type ModelLookups,
  modelNamespaceId,
} from './model-references';
import { inNamespace, namespaceIdOrDefault } from './namespace-id';
import { tableKey } from './storage-description';
import { columnsAreUnique } from './unique-column-sets';

/** The table a foreign key starts from, and the declaration that owns it. */
export interface ForeignKeySourceTable {
  readonly namespaceId: string;
  readonly tableName: string;
  readonly owner: ReferenceOwner;
}

export interface ForeignKeyResolutionContext extends ModelLookups {
  readonly foreignKeyDefaults: ForeignKeyDefaultsState | undefined;
  /** Every table a model or a table node declares, by {@link tableKey}, with its unique column sets. */
  readonly declaredTables: ReadonlyMap<string, readonly (readonly string[])[]>;
}

/** Refuses a foreign key constraint whose target columns are not exactly the primary key or a unique key of the target table: most databases refuse one, and its columns do not identify the one row a relation reads. */
function assertTargetIsUnique(
  owner: ReferenceOwner,
  target: {
    readonly key: string;
    readonly columns: readonly string[];
    readonly description: string;
    readonly kind: 'fields' | 'columns';
    readonly names: readonly string[];
    readonly meta: Record<string, string>;
  },
  context: ForeignKeyResolutionContext,
): void {
  if (columnsAreUnique(target.columns, context.declaredTables.get(target.key) ?? [])) return;
  const { kind, names } = target;
  throw contractError(
    'CONTRACT.FOREIGN_KEY_INVALID',
    `Foreign key on ${referenceOwnerSubject(owner)} references the ${kind} ${names.map((name) => `"${name}"`).join(', ')} of ${target.description}, which are neither its primary key nor unique. Add a unique constraint over exactly those ${kind}, or reference the primary key or a unique key.`,
    {
      meta: {
        ...referenceOwnerMeta(owner),
        ...target.meta,
        [kind]: names,
        reason: 'target-not-unique',
      },
    },
  );
}

/** Resolves a foreign key's target. A cross-space key keeps its foreign space; a local key names either a model of this definition and that model's table, or a table a model or table node declares. */
export function resolveForeignKey(
  fk: ForeignKeyNode,
  sourceTable: ForeignKeySourceTable,
  context: ForeignKeyResolutionContext,
): ForeignKeyAuthoringInput {
  const source = {
    namespaceId: asNamespaceId(sourceTable.namespaceId),
    tableName: sourceTable.tableName,
    columns: fk.columns,
  };
  const options = {
    ...applyFkDefaults(
      {
        ...ifDefined('constraint', fk.constraint),
        ...ifDefined('index', fk.index),
      },
      context.foreignKeyDefaults,
    ),
    ...ifDefined('name', fk.name),
    ...ifDefined('onDelete', fk.onDelete),
    ...ifDefined('onUpdate', fk.onUpdate),
  };
  if (fk.references.spaceId !== undefined) {
    return {
      source,
      target: {
        namespaceId: asNamespaceId(fk.references.namespaceId ?? context.defaultNamespaceId),
        tableName: fk.references.table,
        columns: fk.references.columns,
        spaceId: fk.references.spaceId,
      },
      ...options,
    };
  }

  const { references } = fk;
  if (references.model === undefined) {
    const namespaceId = namespaceIdOrDefault(references.namespaceId, context.defaultNamespaceId);
    if (!context.declaredTables.has(tableKey(namespaceId, references.table))) {
      throw contractError(
        'CONTRACT.TABLE_UNKNOWN',
        `Foreign key on ${referenceOwnerSubject(sourceTable.owner)} references table "${references.table}"${inNamespace(namespaceId)}, which no model or table node declares. Declare the table with a model or a table node, or correct the name.`,
        {
          meta: {
            ...referenceOwnerMeta(sourceTable.owner),
            referencedTable: references.table,
            namespaceId,
          },
        },
      );
    }
    if (options.constraint) {
      assertTargetIsUnique(
        sourceTable.owner,
        {
          key: tableKey(namespaceId, references.table),
          columns: references.columns,
          description: `table "${references.table}"${inNamespace(namespaceId)}`,
          kind: 'columns',
          names: references.columns,
          meta: { referencedTable: references.table, namespaceId },
        },
        context,
      );
    }
    return {
      source,
      target: {
        namespaceId: asNamespaceId(namespaceId),
        tableName: references.table,
        columns: references.columns,
      },
      ...options,
    };
  }

  const targetModel = assertKnownTargetModel(
    context.modelsByName,
    context.modelsByCoordinate,
    sourceTable.owner,
    references.model,
    fk.references.namespaceId,
    'Foreign key',
  );
  assertTargetTableMatches(sourceTable.owner, targetModel, fk.references.table, 'Foreign key');
  const targetNamespaceId = namespaceIdOrDefault(
    fk.references.namespaceId,
    modelNamespaceId(targetModel, context.defaultNamespaceId),
  );
  if (options.constraint) {
    const fieldOfColumn = new Map(targetModel.fields.map((f) => [f.columnName, f.fieldName]));
    assertTargetIsUnique(
      sourceTable.owner,
      {
        key: tableKey(targetNamespaceId, references.table),
        columns: references.columns,
        description: `model "${targetModel.modelName}"`,
        kind: 'fields',
        names: references.columns.map((column) => fieldOfColumn.get(column) ?? column),
        meta: { targetModel: targetModel.modelName },
      },
      context,
    );
  }
  return {
    source,
    target: {
      namespaceId: asNamespaceId(targetNamespaceId),
      tableName: fk.references.table,
      columns: fk.references.columns,
    },
    ...options,
  };
}
