import type {
  ExecutionMutationDefaultPhases,
  ExecutionMutationDefaultValue,
} from '@internal/contract/types';
import {
  composePackAuthoringNamespace,
  resolveToOneRelationNullable,
} from '@internal/contract-authoring';
import {
  type AuthoringEntityTypeNamespace,
  assertTypeAliasesValid,
  isAuthoringEntityTypeDescriptor,
} from '@internal/framework-components/authoring';
import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import {
  assembleGeneratorFunctions,
  type ExtensionPackRef,
  type GeneratorFunctionRegistry,
} from '@internal/framework-components/components';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import type {
  ResolvedEntityHandleRef,
  ResolvedPackEntityHandle,
} from '@internal/sql-contract/entity-handle-lowering-hook';
import {
  indexNullsOrderUnavailableMessage,
  isSqlExpression,
  providesEntityHandleLowering,
  readSqlExpression,
  sqlColumnLength,
} from '@internal/sql-contract/family-wiring';
import type { AuthoredIndexMethod, IndexColumn } from '@internal/sql-contract/index-naming';
import { requireSqlExpression, SqlExpression } from '@internal/sql-contract/sql-expression';
import type { AuthoredStorageTypeInstance } from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { isStructuredError } from '@internal/utils/structured-error';
import type { FutureCase } from '@internal/utils/types';
import type {
  AttachedEntities,
  CheckNode,
  ContractDefinition,
  FieldNode,
  ForeignKeyNode,
  IndexNode,
  ModelNode,
  PrimaryKeyNode,
  RelationNode,
  UniqueConstraintNode,
  ViewModelNode,
} from './contract-definition';
import {
  applyNaming,
  type ContractInput,
  type ContractModelBuilder,
  type DeferredIndexColumn,
  type FieldStateOf,
  type ForeignKeyConstraint,
  type IdConstraint,
  type IndexConstraint,
  type IndexExpressionInput,
  type IndexField,
  indexFieldName,
  isCrossSpaceHandle,
  type ModelAttributesSpec,
  normalizeRelationFieldNames,
  type RelationBuilder,
  type RelationState,
  resolveRelationModelName,
  type ScalarFieldBuilder,
  type SqlStageSpec,
  type UniqueConstraint,
} from './contract-dsl';
import { contractError } from './contract-errors';
import { emitTypedCrossModelFallbackWarnings } from './contract-warnings';
import { isEnumTypeHandle } from './enum-type';
import {
  ensureNamedEntries,
  namedEntriesFrom,
  readNamedEntry,
  writeNamedEntry,
} from './named-entries';
import { inNamespace, perNamespace } from './namespace-id';
import { refuseTypesKey } from './refuse-types-key';
import { manyToManyJoinFields, reverseRelationLocalFields } from './relation-join-fields';
import type { RuntimeModelSpec } from './runtime-model-spec';
import { requiredOverNullableMessage } from './to-one-nullability-message';
import { assertStatesOnlyWhatAViewMay, authoredViewName } from './view-refusals';

type RuntimeModel = ContractModelBuilder<
  string | undefined,
  Record<string, ScalarFieldBuilder>,
  Record<string, RelationBuilder<RelationState>>,
  ModelAttributesSpec | undefined,
  SqlStageSpec | undefined
>;

type RuntimeCollection = {
  readonly databaseTypes: Record<string, AuthoredStorageTypeInstance>;
  readonly models: Record<string, RuntimeModel>;
  readonly modelSpecs: ReadonlyMap<string, RuntimeModelSpec>;
};

/** A column stores no `typeParams` when it has none, as PSL writes it (see "Deterministic emission" in `docs/architecture docs/subsystems/1. Data Contract.md`). */
function withoutEmptyTypeParams(descriptor: ColumnTypeDescriptor): ColumnTypeDescriptor {
  const { typeParams, ...rest } = descriptor;
  return typeParams === undefined || Object.keys(typeParams).length > 0 ? descriptor : rest;
}

function resolveFieldDescriptor(
  modelName: string,
  fieldName: string,
  fieldState: FieldStateOf<ScalarFieldBuilder>,
): ColumnTypeDescriptor {
  if ('descriptor' in fieldState && fieldState.descriptor) {
    return withoutEmptyTypeParams(fieldState.descriptor);
  }

  if ('enumHandle' in fieldState && isEnumTypeHandle(fieldState.enumHandle)) {
    return { codecId: fieldState.enumHandle.codecId };
  }

  throw contractError(
    'CONTRACT.TYPE_UNKNOWN',
    `Field "${modelName}.${fieldName}" does not resolve to a storage descriptor`,
    { meta: { modelName, fieldName, reason: 'unresolved-storage-descriptor' } },
  );
}

function mapFieldNamesToColumnNames(
  modelName: string,
  fieldNames: readonly string[],
  fieldToColumn: Record<string, string>,
): readonly string[] {
  return fieldNames.map((fieldName) => {
    const columnName = readNamedEntry(fieldToColumn, fieldName);
    if (!columnName) {
      throw contractError(
        'CONTRACT.FIELD_UNKNOWN',
        `Unknown field "${modelName}.${fieldName}" in contract definition`,
        { meta: { modelName, fieldName } },
      );
    }
    return columnName;
  });
}

function assertRelationFieldArity(params: {
  readonly modelName: string;
  readonly relationName: string;
  readonly leftLabel: string;
  readonly leftFields: readonly string[];
  readonly rightLabel: string;
  readonly rightFields: readonly string[];
}): void {
  if (params.leftFields.length === params.rightFields.length) {
    return;
  }

  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${params.modelName}.${params.relationName}" maps ${params.leftFields.length} ${params.leftLabel} field(s) to ${params.rightFields.length} ${params.rightLabel} field(s).`,
    {
      meta: {
        modelName: params.modelName,
        relationName: params.relationName,
        reason: 'field-count-mismatch',
      },
    },
  );
}

function resolveInlineIdConstraint(
  spec: Pick<RuntimeModelSpec, 'modelName' | 'fieldBuilders'>,
): IdConstraint | undefined {
  const inlineIdFields: string[] = [];
  let idName: string | undefined;

  for (const [fieldName, fieldBuilder] of Object.entries(spec.fieldBuilders)) {
    const fieldState = fieldBuilder.build();
    if (!fieldState.id) {
      continue;
    }

    inlineIdFields.push(fieldName);
    if (fieldState.id.name) {
      idName = fieldState.id.name;
    }
  }

  if (inlineIdFields.length === 0) {
    return undefined;
  }

  if (inlineIdFields.length > 1) {
    throw contractError(
      'CONTRACT.IDENTITY_INVALID',
      `Model "${spec.modelName}" marks multiple fields with .id(). Use .attributes(...) for compound identities.`,
      {
        meta: { modelName: spec.modelName, reason: 'multiple-inline-ids', fields: inlineIdFields },
      },
    );
  }

  const [inlineIdField] = inlineIdFields;
  if (!inlineIdField) {
    return undefined;
  }

  return {
    kind: 'id',
    fields: [inlineIdField],
    ...(idName ? { name: idName } : {}),
  };
}

function collectInlineUniqueConstraints(spec: RuntimeModelSpec): readonly UniqueConstraint[] {
  const constraints: UniqueConstraint[] = [];

  for (const [fieldName, fieldBuilder] of Object.entries(spec.fieldBuilders)) {
    const fieldState = fieldBuilder.build();
    if (!fieldState.unique) {
      continue;
    }

    constraints.push({
      kind: 'unique',
      fields: [fieldName],
      ...(fieldState.unique.name ? { name: fieldState.unique.name } : {}),
    });
  }

  return constraints;
}

function resolveModelIdConstraint(
  spec: Pick<RuntimeModelSpec, 'modelName' | 'fieldBuilders' | 'attributesSpec'>,
): IdConstraint | undefined {
  const inlineId = resolveInlineIdConstraint(spec);
  const attributeId = spec.attributesSpec?.id;

  if (inlineId && attributeId) {
    throw contractError(
      'CONTRACT.IDENTITY_INVALID',
      `Model "${spec.modelName}" defines identity both inline and in .attributes(...). Pick one identity style.`,
      { meta: { modelName: spec.modelName, reason: 'inline-and-attributes' } },
    );
  }

  const resolvedId = attributeId ?? inlineId;
  if (resolvedId && resolvedId.fields.length === 0) {
    throw contractError(
      'CONTRACT.IDENTITY_INVALID',
      `Model "${spec.modelName}" defines an empty identity. Add at least one field.`,
      { meta: { modelName: spec.modelName, reason: 'empty-identity' } },
    );
  }

  return resolvedId;
}

function resolveModelUniqueConstraints(spec: RuntimeModelSpec): readonly UniqueConstraint[] {
  const attributeUniques = spec.attributesSpec?.uniques ?? [];
  for (const unique of attributeUniques) {
    if (unique.fields.length === 0) {
      throw contractError(
        'CONTRACT.CONSTRAINT_INVALID',
        `Model "${spec.modelName}" defines an empty unique constraint. Add at least one field.`,
        { meta: { modelName: spec.modelName } },
      );
    }
  }

  return [...collectInlineUniqueConstraints(spec), ...attributeUniques];
}

function resolveRelationForeignKeys(
  spec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
): readonly ForeignKeyConstraint[] {
  const foreignKeys: ForeignKeyConstraint[] = [];

  for (const [relationName, relationBuilder] of Object.entries(spec.relations)) {
    const relation = relationBuilder.build();
    if (relation.kind !== 'belongsTo' || !relation.sql?.fk) {
      continue;
    }

    const targetModelName = resolveRelationModelName(relation.toModel);

    // F-relfk: cross-space relations carry a spaceId; skip the local spec lookup
    // and include cross-space coordinates so resolveForeignKeyNodes routes the FK
    // through the cross-space path.
    if (relation.spaceId !== undefined) {
      const fields = normalizeRelationFieldNames(relation.from);
      const targetFields = normalizeRelationFieldNames(relation.to);
      assertRelationFieldArity({
        modelName: spec.modelName,
        relationName,
        leftLabel: 'source',
        leftFields: fields,
        rightLabel: 'target',
        rightFields: targetFields,
      });

      foreignKeys.push({
        kind: 'fk',
        fields,
        targetModel: targetModelName,
        targetFields,
        targetSpaceId: relation.spaceId,
        ...(relation.namespaceId !== undefined ? { targetNamespaceId: relation.namespaceId } : {}),
        ...(relation.tableName !== undefined ? { targetTableName: relation.tableName } : {}),
        ...(relation.sql.fk.name ? { name: relation.sql.fk.name } : {}),
        ...(relation.sql.fk.onDelete ? { onDelete: relation.sql.fk.onDelete } : {}),
        ...(relation.sql.fk.onUpdate ? { onUpdate: relation.sql.fk.onUpdate } : {}),
        ...(relation.sql.fk.constraint !== undefined
          ? { constraint: relation.sql.fk.constraint }
          : {}),
        ...(relation.sql.fk.index !== undefined ? { index: relation.sql.fk.index } : {}),
      });
      continue;
    }

    if (!allSpecs.has(targetModelName)) {
      throw contractError(
        'CONTRACT.MODEL_UNKNOWN',
        `Relation "${spec.modelName}.${relationName}" references unknown model "${targetModelName}"`,
        { meta: { sourceModel: spec.modelName, relationName, targetModel: targetModelName } },
      );
    }

    const fields = normalizeRelationFieldNames(relation.from);
    const targetFields = normalizeRelationFieldNames(relation.to);
    assertRelationFieldArity({
      modelName: spec.modelName,
      relationName,
      leftLabel: 'source',
      leftFields: fields,
      rightLabel: 'target',
      rightFields: targetFields,
    });

    foreignKeys.push({
      kind: 'fk',
      fields,
      targetModel: targetModelName,
      targetFields,
      ...(relation.sql.fk.name ? { name: relation.sql.fk.name } : {}),
      ...(relation.sql.fk.onDelete ? { onDelete: relation.sql.fk.onDelete } : {}),
      ...(relation.sql.fk.onUpdate ? { onUpdate: relation.sql.fk.onUpdate } : {}),
      ...(relation.sql.fk.constraint !== undefined
        ? { constraint: relation.sql.fk.constraint }
        : {}),
      ...(relation.sql.fk.index !== undefined ? { index: relation.sql.fk.index } : {}),
    });
  }

  return foreignKeys;
}

function resolveRelationAnchorFields(spec: RuntimeModelSpec): readonly string[] {
  const idFields = spec.idConstraint?.fields;
  if (idFields && idFields.length > 0) {
    return idFields;
  }

  if ('id' in spec.fieldToColumn) {
    return ['id'];
  }

  throw contractError(
    'CONTRACT.IDENTITY_INVALID',
    `Model "${spec.modelName}" needs an explicit id or an "id" field to anchor non-owning relations`,
    { meta: { modelName: spec.modelName, reason: 'missing-anchor-id' } },
  );
}

function belongsToNullable(
  relationName: string,
  declaredNullable: boolean | undefined,
  spec: RuntimeModelSpec,
  fieldNames: readonly string[],
): boolean {
  const { nullable, contradiction } = resolveToOneRelationNullable({
    declaredNullable,
    localFieldNullability: fieldNames.map(
      (fieldName) => readNamedEntry(spec.fieldBuilders, fieldName)?.build().nullable === true,
    ),
    ownsReference: true,
  });
  // An optional relation over required fields is refused only when it has a foreign key, which the contract build knows.
  if (contradiction === 'declared-optional') return true;
  if (contradiction !== undefined) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      requiredOverNullableMessage(`Relation "${spec.modelName}.${relationName}"`),
      {
        meta: {
          modelName: spec.modelName,
          relationName,
          reason: 'to-one-nullability-mismatch',
        },
      },
    );
  }
  return nullable;
}

function lowerBelongsToRelation(
  relationName: string,
  relation: Extract<RelationState, { kind: 'belongsTo' }>,
  currentSpec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): RelationNode {
  const targetModelName = resolveRelationModelName(relation.toModel);
  const fromFields = normalizeRelationFieldNames(relation.from);
  const toFields = normalizeRelationFieldNames(relation.to);

  assertRelationFieldArity({
    modelName: currentSpec.modelName,
    relationName,
    leftLabel: 'source',
    leftFields: fromFields,
    rightLabel: 'target',
    rightFields: toFields,
  });

  // Cross-space path: the target lives in a different contract space.
  // Resolve from the brand carried on the BelongsToRelation instead of
  // requiring a local model spec — matching how the FK lowering works.
  if (relation.spaceId !== undefined) {
    assertKnownExtensionPack(
      extensions,
      relation.spaceId,
      `Relation "${currentSpec.modelName}.${relationName}"`,
    );
    const parentColumns = mapFieldNamesToColumnNames(
      currentSpec.modelName,
      fromFields,
      currentSpec.fieldToColumn,
    );
    // For cross-space relations, the `to` field names map directly to column
    // names because we have no fieldToColumn map for the remote model.
    return {
      fieldName: relationName,
      toModel: targetModelName,
      toTable: relation.tableName,
      cardinality: 'N:1',
      nullable: belongsToNullable(relationName, relation.optional, currentSpec, fromFields),
      spaceId: relation.spaceId,
      ...(relation.namespaceId !== undefined ? { namespaceId: relation.namespaceId } : {}),
      on: {
        parentTable: currentSpec.sourceName,
        parentColumns,
        childTable: relation.tableName,
        childColumns: toFields,
      },
    };
  }

  const targetSpec = allSpecs.get(targetModelName);
  if (!targetSpec) {
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `Relation "${currentSpec.modelName}.${relationName}" references unknown model "${targetModelName}"`,
      { meta: { sourceModel: currentSpec.modelName, relationName, targetModel: targetModelName } },
    );
  }

  return {
    fieldName: relationName,
    toModel: targetModelName,
    toTable: targetSpec.sourceName,
    cardinality: 'N:1',
    nullable: belongsToNullable(relationName, relation.optional, currentSpec, fromFields),
    on: {
      parentTable: currentSpec.sourceName,
      parentColumns: mapFieldNamesToColumnNames(
        currentSpec.modelName,
        fromFields,
        currentSpec.fieldToColumn,
      ),
      childTable: targetSpec.sourceName,
      childColumns: mapFieldNamesToColumnNames(
        targetSpec.modelName,
        toFields,
        targetSpec.fieldToColumn,
      ),
    },
  };
}

function lowerHasOwnershipRelation(
  relationName: string,
  relation: Extract<RelationState, { kind: 'hasMany' | 'hasOne' }>,
  currentSpec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
): RelationNode {
  const targetModelName = resolveRelationModelName(relation.toModel);
  const targetSpec = allSpecs.get(targetModelName);
  if (!targetSpec) {
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `Relation "${currentSpec.modelName}.${relationName}" references unknown model "${targetModelName}"`,
      { meta: { sourceModel: currentSpec.modelName, relationName, targetModel: targetModelName } },
    );
  }

  const parentFields =
    reverseRelationLocalFields(
      currentSpec,
      relationName,
      relation,
      targetSpec,
      resolveRelationAnchorFields,
    ) ?? resolveRelationAnchorFields(currentSpec);
  const childFields = normalizeRelationFieldNames(relation.by);
  assertRelationFieldArity({
    modelName: currentSpec.modelName,
    relationName,
    leftLabel: 'anchor',
    leftFields: parentFields,
    rightLabel: 'child',
    rightFields: childFields,
  });

  return {
    fieldName: relationName,
    toModel: targetModelName,
    toTable: targetSpec.sourceName,
    ...(relation.kind === 'hasMany'
      ? { cardinality: '1:N' as const }
      : { cardinality: '1:1' as const, nullable: true }),
    on: {
      parentTable: currentSpec.sourceName,
      parentColumns: mapFieldNamesToColumnNames(
        currentSpec.modelName,
        parentFields,
        currentSpec.fieldToColumn,
      ),
      childTable: targetSpec.sourceName,
      childColumns: mapFieldNamesToColumnNames(
        targetSpec.modelName,
        childFields,
        targetSpec.fieldToColumn,
      ),
    },
  };
}

function lowerManyToManyRelation(
  relationName: string,
  relation: Extract<RelationState, { kind: 'manyToMany' }>,
  currentSpec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
): RelationNode {
  const targetModelName = resolveRelationModelName(relation.toModel);
  const targetSpec = allSpecs.get(targetModelName);
  if (!targetSpec) {
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `Relation "${currentSpec.modelName}.${relationName}" references unknown model "${targetModelName}"`,
      { meta: { sourceModel: currentSpec.modelName, relationName, targetModel: targetModelName } },
    );
  }

  const throughModelName = resolveRelationModelName(relation.through);
  const throughSpec = allSpecs.get(throughModelName);
  if (!throughSpec) {
    throw contractError(
      'CONTRACT.MODEL_UNKNOWN',
      `Relation "${currentSpec.modelName}.${relationName}" references unknown through model "${throughModelName}"`,
      { meta: { sourceModel: currentSpec.modelName, relationName, targetModel: throughModelName } },
    );
  }

  const { localFields, targetFields } = manyToManyJoinFields(
    currentSpec,
    relationName,
    relation,
    targetSpec,
    throughSpec,
    resolveRelationAnchorFields,
  );
  const currentAnchorFields = localFields ?? resolveRelationAnchorFields(currentSpec);
  const targetAnchorFields = targetFields ?? resolveRelationAnchorFields(targetSpec);
  const throughFromFields = normalizeRelationFieldNames(relation.from);
  const throughToFields = normalizeRelationFieldNames(relation.to);
  if (
    currentAnchorFields.length !== throughFromFields.length ||
    targetAnchorFields.length !== throughToFields.length
  ) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `Relation "${currentSpec.modelName}.${relationName}" has mismatched many-to-many field counts.`,
      {
        meta: {
          modelName: currentSpec.modelName,
          relationName,
          reason: 'many-to-many-field-count-mismatch',
        },
      },
    );
  }

  return {
    fieldName: relationName,
    toModel: targetModelName,
    toTable: targetSpec.sourceName,
    cardinality: 'N:M',
    through: {
      table: throughSpec.sourceName,
      ...ifDefined('namespaceId', throughSpec.namespace),
      parentColumns: mapFieldNamesToColumnNames(
        throughSpec.modelName,
        throughFromFields,
        throughSpec.fieldToColumn,
      ),
      childColumns: mapFieldNamesToColumnNames(
        throughSpec.modelName,
        throughToFields,
        throughSpec.fieldToColumn,
      ),
      ...ifDefined(
        'targetColumns',
        targetFields === undefined
          ? undefined
          : mapFieldNamesToColumnNames(
              targetSpec.modelName,
              targetFields,
              targetSpec.fieldToColumn,
            ),
      ),
    },
    on: {
      parentTable: currentSpec.sourceName,
      parentColumns: mapFieldNamesToColumnNames(
        currentSpec.modelName,
        currentAnchorFields,
        currentSpec.fieldToColumn,
      ),
      childTable: throughSpec.sourceName,
      childColumns: mapFieldNamesToColumnNames(
        throughSpec.modelName,
        throughFromFields,
        throughSpec.fieldToColumn,
      ),
    },
  };
}

function resolveRelationNode(
  relationName: string,
  relation: RelationState,
  currentSpec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): RelationNode {
  if (relation.kind === 'belongsTo') {
    return lowerBelongsToRelation(relationName, relation, currentSpec, allSpecs, extensions);
  }

  if (relation.kind === 'hasMany' || relation.kind === 'hasOne') {
    return lowerHasOwnershipRelation(relationName, relation, currentSpec, allSpecs);
  }

  if (relation.kind === 'manyToMany') {
    return lowerManyToManyRelation(relationName, relation, currentSpec, allSpecs);
  }

  const later: FutureCase = relation.kind;
  throw new InvariantError(
    `Relation "${currentSpec.modelName}.${relationName}" is of kind "${later}".`,
  );
}

const RELATION_KINDS: Readonly<Record<Exclude<RelationState['kind'], FutureCase>, true>> = {
  belongsTo: true,
  hasMany: true,
  hasOne: true,
  manyToMany: true,
};
const RELATION_MODEL_FORMS: Readonly<
  Record<Exclude<RelationState['toModel']['kind'], FutureCase>, true>
> = { relationModelName: true, lazyRelationModelName: true };

/**
 * Refuses a relation whose state this version cannot read: a relation the DSL builds always passes,
 * so only a state written by hand reaches the refusal.
 */
function assertRelationsReadable(collection: RuntimeCollection): void {
  for (const spec of collection.modelSpecs.values()) {
    for (const [relationName, relationBuilder] of Object.entries(spec.relations)) {
      const relation = relationBuilder.build();
      const models = [
        relation.toModel,
        ...(relation.kind === 'manyToMany' ? [relation.through] : []),
      ];
      const unread = !Object.hasOwn(RELATION_KINDS, relation.kind)
        ? `is of kind "${relation.kind}"`
        : models
            .filter((model) => !Object.hasOwn(RELATION_MODEL_FORMS, model.kind))
            .map((model) => `names its model in a form of kind "${model.kind}"`)[0];
      if (unread !== undefined) {
        throw contractError(
          'CONTRACT.RELATION_INVALID',
          `Relation "${spec.modelName}.${relationName}" ${unread}, which this version does not read. Build it with rel.belongsTo(), rel.hasMany(), rel.hasOne() or rel.manyToMany().`,
          {
            meta: { modelName: spec.modelName, relationName, reason: 'relation-state-unreadable' },
          },
        );
      }
    }
  }
}

function lowerLocalForeignKeyNode(
  spec: RuntimeModelSpec,
  targetSpec: RuntimeModelSpec,
  foreignKey: {
    readonly fields: readonly string[];
    readonly targetFields: readonly string[];
    readonly name?: string | undefined;
    readonly onDelete?: ForeignKeyConstraint['onDelete'] | undefined;
    readonly onUpdate?: ForeignKeyConstraint['onUpdate'] | undefined;
    readonly constraint?: boolean | undefined;
    readonly index?: boolean | string | undefined;
  },
): ForeignKeyNode {
  return {
    columns: mapFieldNamesToColumnNames(spec.modelName, foreignKey.fields, spec.fieldToColumn),
    references: {
      model: targetSpec.modelName,
      table: targetSpec.sourceName,
      columns: mapFieldNamesToColumnNames(
        targetSpec.modelName,
        foreignKey.targetFields,
        targetSpec.fieldToColumn,
      ),
    },
    ...(foreignKey.name ? { name: foreignKey.name } : {}),
    ...(foreignKey.onDelete ? { onDelete: foreignKey.onDelete } : {}),
    ...(foreignKey.onUpdate ? { onUpdate: foreignKey.onUpdate } : {}),
    ...(foreignKey.constraint !== undefined ? { constraint: foreignKey.constraint } : {}),
    ...(foreignKey.index !== undefined ? { index: foreignKey.index } : {}),
  };
}

function lowerCrossSpaceForeignKeyNode(
  spec: RuntimeModelSpec,
  foreignKey: {
    readonly fields: readonly string[];
    readonly targetFields: readonly string[];
    readonly targetModel: string;
    readonly targetSpaceId: string;
    readonly targetNamespaceId?: string;
    readonly targetTableName?: string;
    readonly name?: string | undefined;
    readonly onDelete?: ForeignKeyConstraint['onDelete'] | undefined;
    readonly onUpdate?: ForeignKeyConstraint['onUpdate'] | undefined;
    readonly constraint?: boolean | undefined;
    readonly index?: boolean | string | undefined;
  },
): ForeignKeyNode {
  if (foreignKey.targetTableName === undefined) {
    throw contractError(
      'CONTRACT.FOREIGN_KEY_INVALID',
      `Foreign key on "${spec.modelName}" references model "${foreignKey.targetModel}" in contract space "${foreignKey.targetSpaceId}" but the target table name is unknown: the handle's .sql() stage is a factory function, so its table cannot be read statically, or it names a view, which a foreign key cannot reference. Declare the target model's .sql() stage with a static object carrying \`table\`, or remove the foreign key.`,
      {
        meta: {
          sourceModel: spec.modelName,
          targetModel: foreignKey.targetModel,
          spaceId: foreignKey.targetSpaceId,
        },
      },
    );
  }
  return {
    columns: mapFieldNamesToColumnNames(spec.modelName, foreignKey.fields, spec.fieldToColumn),
    references: {
      model: foreignKey.targetModel,
      table: foreignKey.targetTableName,
      columns: foreignKey.targetFields,
      ...(foreignKey.targetNamespaceId !== undefined
        ? { namespaceId: foreignKey.targetNamespaceId }
        : {}),
      spaceId: foreignKey.targetSpaceId,
    },
    ...(foreignKey.name ? { name: foreignKey.name } : {}),
    ...(foreignKey.onDelete ? { onDelete: foreignKey.onDelete } : {}),
    ...(foreignKey.onUpdate ? { onUpdate: foreignKey.onUpdate } : {}),
    ...(foreignKey.constraint !== undefined ? { constraint: foreignKey.constraint } : {}),
    ...(foreignKey.index !== undefined ? { index: foreignKey.index } : {}),
  };
}

function assertKnownExtensionPack(
  extensions: Record<string, ExtensionPackRef<'sql', string>> | undefined,
  spaceId: string,
  context: string,
): void {
  if (extensions !== undefined && Object.hasOwn(extensions, spaceId)) {
    return;
  }
  throw contractError(
    'CONTRACT.PACK_MISSING',
    `${context} references contract space "${spaceId}" but "${spaceId}" is not declared in extensions. Add the pack to extensions.`,
    { meta: { spaceId, context } },
  );
}

function resolveForeignKeyNodes(
  spec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): readonly ForeignKeyNode[] {
  const relationForeignKeys = resolveRelationForeignKeys(spec, allSpecs).map((foreignKey) => {
    // F-relfk: relation-derived FKs for cross-space targets carry targetSpaceId;
    // route them through the cross-space path, just like explicit sql() FKs.
    if (foreignKey.targetSpaceId !== undefined) {
      assertKnownExtensionPack(
        extensions,
        foreignKey.targetSpaceId,
        `Relation-derived foreign key on "${spec.modelName}"`,
      );
      return lowerCrossSpaceForeignKeyNode(spec, {
        ...foreignKey,
        targetSpaceId: foreignKey.targetSpaceId,
      });
    }

    const targetSpec = allSpecs.get(foreignKey.targetModel);
    if (!targetSpec) {
      throw contractError(
        'CONTRACT.MODEL_UNKNOWN',
        `Foreign key on "${spec.modelName}" references unknown model "${foreignKey.targetModel}"`,
        { meta: { sourceModel: spec.modelName, targetModel: foreignKey.targetModel } },
      );
    }

    return lowerLocalForeignKeyNode(spec, targetSpec, foreignKey);
  });

  const sqlForeignKeys = (spec.sqlSpec?.foreignKeys ?? []).map((foreignKey) => {
    if (foreignKey.targetSpaceId !== undefined) {
      assertKnownExtensionPack(
        extensions,
        foreignKey.targetSpaceId,
        `Foreign key on "${spec.modelName}"`,
      );
      return lowerCrossSpaceForeignKeyNode(spec, {
        ...foreignKey,
        targetSpaceId: foreignKey.targetSpaceId,
      });
    }

    const targetSpec = allSpecs.get(foreignKey.targetModel);
    if (!targetSpec) {
      throw contractError(
        'CONTRACT.MODEL_UNKNOWN',
        `Foreign key on "${spec.modelName}" references unknown model "${foreignKey.targetModel}"`,
        { meta: { sourceModel: spec.modelName, targetModel: foreignKey.targetModel } },
      );
    }

    return lowerLocalForeignKeyNode(spec, targetSpec, foreignKey);
  });

  return [...relationForeignKeys, ...sqlForeignKeys];
}

/**
 * Resolves a deferred index expression's field refs the way the field-tuple form
 * resolves its columns, and pairs each with the codec the column stores through
 * so a renderer can refuse a column it cannot express.
 */
function resolveDeferredColumns(
  spec: Pick<RuntimeModelSpec, 'modelName' | 'fieldToColumn'>,
  fieldNames: readonly string[],
  fieldCodecIds: Readonly<Record<string, string>>,
): readonly DeferredIndexColumn[] {
  const columnNames = mapFieldNamesToColumnNames(spec.modelName, fieldNames, spec.fieldToColumn);
  return fieldNames.map((fieldName, position) => {
    const name = columnNames[position];
    const codecId = readNamedEntry(fieldCodecIds, fieldName);
    if (name === undefined || codecId === undefined) {
      throw new InvariantError(
        `Deferred index expression on "${spec.modelName}" resolved no column for field "${fieldName}"`,
      );
    }
    return { name, codecId };
  });
}

/**
 * The text of an index expression. A string has no `render`, and `'render' in` a string throws a
 * `TypeError`, so the `sql` value is recognized first and anything else is refused last.
 */
function indexExpressionText(
  spec: Pick<RuntimeModelSpec, 'modelName' | 'fieldToColumn'>,
  expression: IndexExpressionInput,
  fieldCodecIds: Readonly<Record<string, string>>,
  owner: string,
): string {
  const sqlExpression = readSqlExpression(expression);
  if (sqlExpression !== undefined) return sqlExpression.text;
  if (typeof expression === 'object' && expression !== null && 'render' in expression) {
    return renderedSqlText(
      expression.render(
        resolveDeferredColumns(
          spec,
          expression.fields.map((ref) => ref.fieldName),
          fieldCodecIds,
        ),
      ),
      `${owner} expression`,
    );
  }
  return requireSqlExpression(expression, `${owner} expression`).text;
}

function renderedSqlText(rendered: string, what: string): string {
  try {
    return new SqlExpression(rendered).text;
  } catch (cause) {
    if (!isStructuredError(cause) || cause.code !== 'CONTRACT.SQL_EXPRESSION_INVALID') throw cause;
    throw contractError('CONTRACT.SQL_EXPRESSION_INVALID', `${what}: ${cause.message}`, {
      meta: { what, ...cause.meta },
      cause,
    });
  }
}

function constraintOwner(
  kind: 'Index' | 'Check',
  modelName: string,
  constraint: { readonly name?: string | undefined; readonly map?: string | undefined },
): string {
  const name = constraint.name ?? constraint.map;
  return name === undefined ? `${kind} on "${modelName}"` : `${kind} "${name}"`;
}

/** The fields an index covers, in order: its own, or those of its deferred expression. */
function coveredFieldNames(index: IndexConstraint): readonly string[] {
  if (index.fields !== undefined) return index.fields.map(indexFieldName);
  const { expression } = index;
  if (expression === undefined || isSqlExpression(expression) || typeof expression !== 'object') {
    return [];
  }
  return expression.fields.map((ref) => ref.fieldName);
}

function indexColumnsOf(
  spec: Pick<RuntimeModelSpec, 'modelName' | 'fieldToColumn'>,
  fields: readonly IndexField[],
  requiredCapabilities: readonly string[],
): readonly IndexColumn[] {
  for (const field of fields) {
    const fieldName = indexFieldName(field);
    if (
      typeof field !== 'string' &&
      field.nulls !== undefined &&
      !requiredCapabilities.includes(`${DATABASE}.indexNullsOrder`)
    ) {
      throw contractError(
        'CONTRACT.INDEX_INVALID',
        indexNullsOrderUnavailableMessage(spec.modelName, fieldName),
        {
          meta: {
            modelName: spec.modelName,
            fieldName,
            capability: `${DATABASE}.indexNullsOrder`,
          },
        },
      );
    }
  }
  const columnNames = mapFieldNamesToColumnNames(
    spec.modelName,
    fields.map(indexFieldName),
    spec.fieldToColumn,
  );
  return fields.map((field, position): IndexColumn => {
    const name = columnNames[position];
    if (name === undefined) {
      throw new InvariantError(
        `Index on "${spec.modelName}" resolved no column for field "${indexFieldName(field)}"`,
      );
    }
    if (typeof field === 'string') return name;
    if (field.direction !== undefined) {
      return { name, direction: field.direction, ...ifDefined('nulls', field.nulls) };
    }
    if (field.nulls !== undefined) return { name, nulls: field.nulls };
    throw contractError(
      'CONTRACT.INDEX_INVALID',
      `\`sort(${field.field})\` needs a direction or a nulls placement; write the plain column for an index column without ordering.`,
      { meta: { modelName: spec.modelName, fieldName: field.field } },
    );
  });
}

/**
 * The generators a field's `.onCreate(...)` and `.onUpdate(...)` calls resolve to for its column.
 */
function resolveGeneratorCalls(input: {
  readonly modelName: string;
  readonly fieldName: string;
  readonly fieldState: FieldStateOf<ScalarFieldBuilder>;
  readonly descriptor: ColumnTypeDescriptor;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly columnLength: ColumnLength;
}): ExecutionMutationDefaultPhases | undefined {
  const { modelName, fieldName, fieldState, descriptor, generatorFunctions } = input;
  const calls = fieldState.generatorCalls;
  if (calls === undefined) return undefined;
  const typeParams = descriptor.typeParams;
  const column = {
    codecId: descriptor.codecId,
    typeParams,
    length: input.columnLength(descriptor.codecId, typeParams),
  };
  const phases: {
    onCreate?: ExecutionMutationDefaultValue;
    onUpdate?: ExecutionMutationDefaultValue;
  } = {};
  for (const phase of ['onCreate', 'onUpdate'] as const) {
    const call = calls[phase];
    if (call === undefined) continue;
    if (fieldState.many !== false) {
      throw contractError(
        'CONTRACT.DEFAULT_INVALID',
        `Field "${modelName}.${fieldName}" is a list and cannot use .${phase}(${call.name}()). Lists have no per-element generated values; remove .${phase}(...).`,
        {
          meta: {
            modelName,
            fieldName,
            codecId: column.codecId,
            function: call.name,
            reason: 'generator-on-list',
          },
        },
      );
    }
    const resolution = generatorFunctions.resolve(call, column);
    if (resolution.ok) {
      phases[phase] = resolution.generator;
      continue;
    }
    const meta = { modelName, fieldName, codecId: column.codecId, function: call.name };
    const applying = () =>
      generatorFunctions.functionsFor(column.codecId).map(({ name }) => `${name}()`);
    switch (resolution.reason) {
      case 'unknown-function':
        throw contractError(
          'CONTRACT.DEFAULT_INVALID',
          `Field "${modelName}.${fieldName}": no pack in the contract declares the generator function "${call.name}".`,
          { meta: { ...meta, reason: 'generator-unknown' } },
        );
      case 'refused':
        throw contractError(
          'CONTRACT.DEFAULT_INVALID',
          `Field "${modelName}.${fieldName}": ${resolution.message}`,
          { meta: { ...meta, reason: 'generator-not-applicable' } },
        );
      case 'not-bound': {
        const functions = applying();
        throw contractError(
          'CONTRACT.DEFAULT_INVALID',
          `Field "${modelName}.${fieldName}": ${call.name}() does not apply to codec "${column.codecId}". ${functions.length === 0 ? 'No generator function applies to this codec.' : `Functions that apply: ${functions.join(', ')}.`}`,
          { meta: { ...meta, reason: 'generator-not-applicable' } },
        );
      }
      default: {
        const later: FutureCase = resolution.reason;
        throw new InvariantError(`A generator function did not resolve for the reason "${later}".`);
      }
    }
  }
  return phases;
}

/** The fields of a model with their columns, and the codec of each field for index expressions that are rendered later. */
function resolveFieldNodes(
  spec: RuntimeModelSpec,
  generatorFunctions: GeneratorFunctionRegistry,
  columnLength: ColumnLength,
): {
  readonly fields: readonly FieldNode[];
  readonly fieldCodecIds: Readonly<Record<string, string>>;
} {
  const fields: FieldNode[] = [];
  const fieldCodecIds: Record<string, string> = {};

  for (const [fieldName, fieldBuilder] of Object.entries(spec.fieldBuilders)) {
    const fieldState = fieldBuilder.build();
    const descriptor = resolveFieldDescriptor(spec.modelName, fieldName, fieldState);
    const columnName = readNamedEntry(spec.fieldToColumn, fieldName);
    if (!columnName) {
      throw new InvariantError(
        `Column name resolution failed for "${spec.modelName}.${fieldName}"`,
      );
    }
    writeNamedEntry(fieldCodecIds, fieldName, descriptor.codecId, {
      kind: 'field',
      modelName: spec.modelName,
    });

    const enumHandle =
      'enumHandle' in fieldState && isEnumTypeHandle(fieldState.enumHandle)
        ? fieldState.enumHandle
        : undefined;
    const executionDefaults = resolveGeneratorCalls({
      modelName: spec.modelName,
      fieldName,
      fieldState,
      descriptor,
      generatorFunctions,
      columnLength,
    });

    fields.push({
      fieldName,
      columnName,
      descriptor,
      nullable: fieldState.nullable,
      many: fieldState.many !== false,
      ...(fieldState.many !== false ? { elementNullable: fieldState.many.elementNullable } : {}),
      ...(fieldState.default ? { default: fieldState.default } : {}),
      ...ifDefined('executionDefaults', executionDefaults),
      ...(enumHandle !== undefined ? { enumTypeHandle: enumHandle } : {}),
    });
  }

  return { fields, fieldCodecIds };
}

function resolveRelationNodes(
  spec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): readonly RelationNode[] {
  return Object.entries(spec.relations).map(([relationName, relationBuilder]) =>
    resolveRelationNode(relationName, relationBuilder.build(), spec, allSpecs, extensions),
  );
}

function resolveViewModelNode(
  spec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  generatorFunctions: GeneratorFunctionRegistry,
  columnLength: ColumnLength,
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): ViewModelNode {
  const { fields } = resolveFieldNodes(spec, generatorFunctions, columnLength);
  const uniqueKeys = resolveModelUniqueConstraints(spec).map((unique) => ({
    columns: mapFieldNamesToColumnNames(spec.modelName, unique.fields, spec.fieldToColumn),
  }));
  const relations = resolveRelationNodes(spec, allSpecs, extensions);
  return {
    modelName: spec.modelName,
    viewName: spec.sourceName,
    ...ifDefined('namespaceId', spec.namespace),
    fields,
    ...(uniqueKeys.length > 0 ? { uniqueKeys } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    ...ifDefined(
      'control',
      blindCast<
        ViewModelNode['control'],
        'the build refuses a policy a view may not have, which a caller past the types can give'
      >(spec.sqlSpec?.control),
    ),
  };
}

function resolveModelNode(
  spec: RuntimeModelSpec,
  allSpecs: ReadonlyMap<string, RuntimeModelSpec>,
  generatorFunctions: GeneratorFunctionRegistry,
  columnLength: ColumnLength,
  requiredCapabilities: readonly string[],
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): ModelNode {
  const { fields, fieldCodecIds } = resolveFieldNodes(spec, generatorFunctions, columnLength);
  const { idConstraint } = spec;
  const uniques = resolveModelUniqueConstraints(spec).map((unique) => ({
    columns: mapFieldNamesToColumnNames(spec.modelName, unique.fields, spec.fieldToColumn),
    ...(unique.name ? { name: unique.name } : {}),
  })) satisfies readonly UniqueConstraintNode[];
  const indexes = (spec.sqlSpec?.indexes ?? []).map((index): IndexNode => {
    // Carried verbatim rather than narrowed: the constraint type already
    // forbids options without a type, but a caller that suppresses the
    // compile error still reaches here, and dropping the orphaned options
    // would hide it from lowerAuthoredIndex's runtime backstop.
    const options =
      typeof index.options === 'function'
        ? index.options(resolveDeferredColumns(spec, coveredFieldNames(index), fieldCodecIds))
        : index.options;
    const method = blindCast<
      AuthoredIndexMethod,
      'the constraint type carries the union; reading the two fields separately loses the correlation'
    >({ type: index.type, options });
    const owner = constraintOwner('Index', spec.modelName, index);
    const carried = {
      where:
        index.where === undefined
          ? undefined
          : requireSqlExpression(index.where, `${owner} where`).text,
      unique: index.unique,
      name: index.name,
      map: index.map,
      ...method,
    };
    return index.expression !== undefined
      ? {
          ...carried,
          expression: indexExpressionText(spec, index.expression, fieldCodecIds, owner),
        }
      : {
          ...carried,
          columns: indexColumnsOf(spec, index.fields ?? [], requiredCapabilities),
        };
  });
  const checks = (spec.sqlSpec?.checks ?? []).map(
    (authoredCheck): CheckNode => ({
      expression: requireSqlExpression(
        authoredCheck.expression,
        `${constraintOwner('Check', spec.modelName, authoredCheck)} expression`,
      ).text,
      name: authoredCheck.name,
      map: authoredCheck.map,
    }),
  );
  const foreignKeys = resolveForeignKeyNodes(spec, allSpecs, extensions);
  const relations = resolveRelationNodes(spec, allSpecs, extensions);

  return {
    modelName: spec.modelName,
    tableName: spec.sourceName,
    ...(spec.namespace !== undefined ? { namespaceId: spec.namespace } : {}),
    fields,
    ...(idConstraint
      ? {
          id: {
            columns: mapFieldNamesToColumnNames(
              spec.modelName,
              idConstraint.fields,
              spec.fieldToColumn,
            ),
            ...(idConstraint.name ? { name: idConstraint.name } : {}),
          } satisfies PrimaryKeyNode,
        }
      : {}),
    ...(uniques.length > 0 ? { uniques } : {}),
    ...(indexes.length > 0 ? { indexes } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...(foreignKeys.length > 0 ? { foreignKeys } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    ...ifDefined('control', spec.sqlSpec?.control),
  };
}

/**
 * `ContractInput`'s `Extensions` parameter defaults to `undefined`, but lowering
 * reads the extension-pack record at runtime, so the input is widened here.
 */
type LoweringInput = Omit<ContractInput, 'extensions'> & {
  readonly extensions?: Record<string, ExtensionPackRef<'sql', string>> | undefined;
};

type ColumnLength = (
  codecId: string,
  typeParams: Readonly<Record<string, unknown>> | undefined,
) => number | undefined;

function columnLengthOf(definition: LoweringInput): ColumnLength {
  const { codecLookup, dataTypeLookup } = definition;
  return (codecId, typeParams) => {
    const dataTypeId = codecLookup.descriptorFor(codecId)?.dataType;
    return sqlColumnLength(
      dataTypeId === undefined ? undefined : dataTypeLookup.get(dataTypeId),
      typeParams,
    );
  };
}

function collectRuntimeModelSpecs(definition: LoweringInput): RuntimeCollection {
  const databaseTypes = namedEntriesFrom(
    Object.entries<AuthoredStorageTypeInstance>(definition.databaseTypes ?? {}),
    { kind: 'databaseType' },
  );
  const models = namedEntriesFrom(
    Object.entries((definition.models ?? {}) as Record<string, RuntimeModel>),
    { kind: 'model', namespaceId: undefined },
  );

  const modelSpecs = new Map<string, RuntimeModelSpec>();
  const tableOwners = new Map<string, string>();

  for (const [modelName, modelDefinition] of Object.entries(models)) {
    const tokenModelName = modelDefinition.stageOne.modelName;
    if (tokenModelName && tokenModelName !== modelName) {
      throw contractError(
        'CONTRACT.MODEL_TOKEN_INVALID',
        `Model token "${tokenModelName}" must be assigned to models.${tokenModelName}. Received models.${modelName}.`,
        { meta: { tokenModelName, assignedKey: modelName } },
      );
    }

    const attributesSpec = modelDefinition.buildAttributesSpec();
    const sqlSpec = modelDefinition.buildSqlSpec();
    const viewName = authoredViewName(modelName, sqlSpec);
    if (viewName !== undefined) {
      assertStatesOnlyWhatAViewMay(
        {
          modelName,
          fieldBuilders: modelDefinition.stageOne.fields,
          relations: modelDefinition.stageOne.relations,
          attributesSpec,
          sqlSpec,
        },
        viewName,
      );
    }
    const sourceName =
      viewName ?? sqlSpec?.table ?? applyNaming(modelName, definition.naming?.tables);
    // Table names are unique per namespace, not globally. Key the collision
    // check by a tuple so namespace/table boundaries remain unambiguous.
    const namespaceId = modelDefinition.stageOne.namespace ?? definition.target.defaultNamespaceId;
    const tableKey = JSON.stringify([namespaceId, sourceName]);
    const existingModel = viewName === undefined ? tableOwners.get(tableKey) : undefined;
    if (existingModel) {
      throw contractError(
        'CONTRACT.NAME_DUPLICATE',
        `Models "${existingModel}" and "${modelName}" both map to table "${sourceName}".`,
        { meta: { kind: 'table', name: sourceName, first: existingModel, second: modelName } },
      );
    }
    // The build refuses a view with the name of a table or of another view, and says which of the two it is.
    if (viewName === undefined) tableOwners.set(tableKey, modelName);

    const fieldToColumn: Record<string, string> = {};
    const columnOwners = new Map<string, string>();

    for (const [fieldName, fieldBuilder] of Object.entries(modelDefinition.stageOne.fields)) {
      const fieldState = fieldBuilder.build();
      const columnName =
        fieldState.columnName ?? applyNaming(fieldName, definition.naming?.columns);
      const existingField = columnOwners.get(columnName);
      if (existingField) {
        throw contractError(
          'CONTRACT.NAME_DUPLICATE',
          `Model "${modelName}" maps both "${existingField}" and "${fieldName}" to column "${columnName}".`,
          { meta: { kind: 'column', name: columnName, first: existingField, second: fieldName } },
        );
      }
      columnOwners.set(columnName, fieldName);
      writeNamedEntry(fieldToColumn, fieldName, columnName, { kind: 'field', modelName });
    }

    const fieldBuilders = modelDefinition.stageOne.fields;
    const idConstraint = resolveModelIdConstraint({ modelName, fieldBuilders, attributesSpec });
    modelSpecs.set(modelName, {
      modelName,
      sourceName,
      sourceKind: viewName === undefined ? 'table' : 'view',
      namespace: modelDefinition.stageOne.namespace,
      fieldBuilders,
      fieldToColumn,
      relations: modelDefinition.stageOne.relations,
      attributesSpec,
      sqlSpec,
      idConstraint,
    });
  }

  return {
    databaseTypes,
    models,
    modelSpecs,
  };
}

function lowerModels(
  collection: RuntimeCollection,
  generatorFunctions: GeneratorFunctionRegistry,
  columnLength: ColumnLength,
  requiredCapabilities: readonly string[],
  extensions?: Record<string, ExtensionPackRef<'sql', string>>,
): { readonly models: readonly ModelNode[]; readonly viewModels: readonly ViewModelNode[] } {
  assertRelationsReadable(collection);
  emitTypedCrossModelFallbackWarnings(collection);

  const { modelSpecs } = collection;
  const specs = [...modelSpecs.values()];
  return {
    models: specs
      .filter(({ sourceKind }) => sourceKind === 'table')
      .map((spec) =>
        resolveModelNode(
          spec,
          modelSpecs,
          generatorFunctions,
          columnLength,
          requiredCapabilities,
          extensions,
        ),
      ),
    viewModels: specs
      .filter(({ sourceKind }) => sourceKind === 'view')
      .map((spec) =>
        resolveViewModelNode(spec, modelSpecs, generatorFunctions, columnLength, extensions),
      ),
  };
}

/**
 * Kind-agnostic walk over the author-declared `entities` handle list:
 *
 * 1. Index the bound packs' `entityTypes` contributions by discriminator so
 *    each handle's `entityKind` maps to the pack that registered it; a
 *    handle whose kind no composed pack registers is an error naming the
 *    kind.
 * 2. Resolve each handle's declared model refs (`handle.refs`, actual
 *    model-handle objects) to storage table coordinates — identity against
 *    the contract's `models` record first, then the handle's declared model
 *    name against the build's model specs; never by re-deriving a table
 *    name. A cross-space (extensionModel) handle resolves to its own
 *    coordinate annotated with `spaceId`.
 * 3. Call each owning pack's batch lowering hook once with all of its
 *    claimed handles, and fold the returned rows into the namespace-scoped
 *    attachments (namespace → kind → key), rejecting two different entities
 *    in one slot. The result becomes `ContractDefinition.attachedEntities`.
 *
 * No entity kind is named anywhere in this walk.
 */
function lowerPackEntityHandles(
  definition: LoweringInput,
  modelSpecs: ReadonlyMap<string, RuntimeModelSpec>,
): AttachedEntities | undefined {
  const entities = definition.entities;
  if (entities === undefined || entities.length === 0) return undefined;

  const components: readonly {
    readonly authoring?: import('@internal/framework-components/authoring').AuthoringContributions;
  }[] = [
    definition.target,
    ...Object.values<ExtensionPackRef<'sql', string>>(definition.extensions ?? {}),
  ];
  const owningComponent = new Map<string, (typeof components)[number]>();
  const walkEntityTypes = (
    namespace: AuthoringEntityTypeNamespace,
    component: (typeof components)[number],
  ): void => {
    for (const value of Object.values(namespace)) {
      if (isAuthoringEntityTypeDescriptor(value)) {
        owningComponent.set(value.discriminator, component);
      } else {
        walkEntityTypes(value, component);
      }
    }
  };
  for (const component of components) {
    const entityTypes = component.authoring?.entityTypes;
    if (entityTypes !== undefined) walkEntityTypes(entityTypes, component);
  }

  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const modelNamesByIdentity = new Map<unknown, string>();
  for (const [modelName, modelBuilder] of Object.entries(definition.models ?? {})) {
    modelNamesByIdentity.set(modelBuilder, modelName);
  }
  const coordinateOf = (modelName: string): ResolvedEntityHandleRef | undefined => {
    const spec = modelSpecs.get(modelName);
    if (spec === undefined) return undefined;
    return {
      kind: 'resolved',
      namespaceId: spec.namespace ?? defaultNamespaceId,
      tableName: spec.sourceName,
      modelName,
    };
  };
  const declaredModelName = (value: unknown): string | undefined => {
    if (typeof value !== 'object' || value === null || !('stageOne' in value)) return undefined;
    const stageOne = value.stageOne;
    if (typeof stageOne !== 'object' || stageOne === null || !('modelName' in stageOne)) {
      return undefined;
    }
    return typeof stageOne.modelName === 'string' ? stageOne.modelName : undefined;
  };
  const assertStoredInTable = (entityKind: string, ref: ResolvedEntityHandleRef): void => {
    const spec =
      ref.kind === 'resolved' && ref.modelName !== undefined
        ? modelSpecs.get(ref.modelName)
        : undefined;
    if (spec?.sourceKind !== 'view') return;
    throw contractError(
      'CONTRACT.ARGUMENT_INVALID',
      `The "entities" of the contract declare a "${entityKind}" on model "${spec.modelName}", which is read from the view "${spec.sourceName}". Only a table can have one. Remove it, or declare it on the tables the view reads.`,
      {
        meta: {
          modelName: spec.modelName,
          view: spec.sourceName,
          property: entityKind,
          reason: 'not-allowed-on-view',
        },
      },
    );
  };
  const resolveRef = (value: unknown): ResolvedEntityHandleRef => {
    const modelName = declaredModelName(value);
    if (isCrossSpaceHandle(value)) {
      const tableName = value.tableName;
      const namespaceId = value.stageOne.namespace;
      if (tableName !== undefined && namespaceId !== undefined) {
        return {
          kind: 'cross-space',
          spaceId: value.spaceId,
          namespaceId,
          tableName,
          ...ifDefined('modelName', modelName),
        };
      }
      return { kind: 'unresolved', ...ifDefined('modelName', modelName) };
    }
    const identityName = modelNamesByIdentity.get(value);
    const resolved =
      (identityName !== undefined ? coordinateOf(identityName) : undefined) ??
      (modelName !== undefined ? coordinateOf(modelName) : undefined);
    return resolved ?? { kind: 'unresolved', ...ifDefined('modelName', modelName) };
  };

  const claimed = new Map<(typeof components)[number], ResolvedPackEntityHandle[]>();
  for (const handle of entities) {
    const component = owningComponent.get(handle.entityKind);
    if (component === undefined) {
      throw contractError(
        'CONTRACT.ENTITY_KIND_UNKNOWN',
        `defineContract: entities contains a handle with entityKind "${handle.entityKind}", which no composed pack registers. Compose a pack whose entityTypes contribution claims "${handle.entityKind}", or remove the handle.`,
        { meta: { entityKind: handle.entityKind } },
      );
    }
    const refs: Record<string, ResolvedEntityHandleRef> = {};
    for (const [refName, refValue] of Object.entries(handle.refs ?? {})) {
      const ref = resolveRef(refValue);
      assertStoredInTable(handle.entityKind, ref);
      refs[refName] = ref;
    }
    const forComponent = claimed.get(component) ?? [];
    forComponent.push({ handle, refs });
    claimed.set(component, forComponent);
  }

  const pack: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const [component, handles] of claimed) {
    const authoring = component.authoring;
    if (!providesEntityHandleLowering(authoring)) {
      const kinds = [...new Set(handles.map((entry) => entry.handle.entityKind))].sort();
      throw contractError(
        'CONTRACT.PACK_CONTRIBUTION_INVALID',
        `defineContract: entityKind(s) ${kinds.map((kind) => `"${kind}"`).join(', ')} are registered by a pack that does not implement entity-handle lowering (no lowerEntityHandles on its authoring contributions).`,
        { meta: { entityKinds: kinds, reason: 'missing-lowerEntityHandles' } },
      );
    }
    for (const row of authoring.lowerEntityHandles({ handles, defaultNamespaceId })) {
      const forNamespace = ensureNamedEntries(pack, row.namespaceId, {
        kind: 'namespace',
        modelName: undefined,
        tableName: undefined,
        entityKind: row.entityKind,
        entityName: row.key,
      });
      const forKind = readNamedEntry(forNamespace, row.entityKind) ?? {};
      forNamespace[row.entityKind] = forKind;
      const existing = readNamedEntry(forKind, row.key);
      if (existing !== undefined && existing !== row.entity) {
        throw contractError(
          'CONTRACT.NAME_DUPLICATE',
          `defineContract: two different "${row.entityKind}" entities named "${row.key}"${inNamespace(row.namespaceId)} — pack-entity names must be unique${perNamespace(row.namespaceId)}.`,
          { meta: { kind: row.entityKind, name: row.key, namespaceId: row.namespaceId } },
        );
      }
      writeNamedEntry(forKind, row.key, row.entity, {
        kind: 'entity',
        entityKind: row.entityKind,
        namespaceId: row.namespaceId,
      });
    }
  }
  return pack;
}

export function buildContractDefinition(definition: LoweringInput): ContractDefinition {
  refuseTypesKey(definition, 'buildContractDefinition');
  const collection = collectRuntimeModelSpecs(definition);
  const packs = [
    definition.family,
    definition.target,
    ...Object.values<ExtensionPackRef<'sql', string>>(definition.extensions ?? {}),
  ];
  const generatorFunctions = assembleGeneratorFunctions(packs);
  const columnLength = columnLengthOf(definition);
  assertTypeAliasesValid(composePackAuthoringNamespace(packs, 'type'), {
    generatorFunctions,
    paramsSchemaOf: (codecId) => definition.codecLookup.descriptorFor(codecId)?.paramsSchema,
    fieldLength: ({ codecId, typeParams }) => columnLength(codecId, typeParams),
  });
  const { models, viewModels } = lowerModels(
    collection,
    generatorFunctions,
    columnLength,
    definition.requiredCapabilities ?? [],
    definition.extensions,
  );
  const attachedEntities = lowerPackEntityHandles(definition, collection.modelSpecs);

  return {
    target: definition.target,
    ...ifDefined('defaultControlPolicy', definition.defaultControlPolicy),
    ...(definition.extensions ? { extensions: definition.extensions } : {}),
    ...ifDefined('requiredCapabilities', definition.requiredCapabilities),
    ...(definition.storageHash ? { storageHash: definition.storageHash } : {}),
    ...(definition.foreignKeyDefaults ? { foreignKeyDefaults: definition.foreignKeyDefaults } : {}),
    ...(Object.keys(collection.databaseTypes).length > 0
      ? { databaseTypes: collection.databaseTypes }
      : {}),
    ...(definition.namespaces ? { namespaces: definition.namespaces } : {}),
    warnings: undefined,
    createNamespace: definition.createNamespace,
    ...(definition.enums && Object.keys(definition.enums).length > 0
      ? { enums: definition.enums }
      : {}),
    ...(attachedEntities && Object.keys(attachedEntities).length > 0 ? { attachedEntities } : {}),
    models,
    ...(viewModels.length > 0 ? { viewModels } : {}),
  };
}
