import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  JoinAst,
  ListExpression,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { blindCast, castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import {
  addressedModel,
  assertReturningCapability,
  columnOfContractField,
  getModelFields,
  hasContractCapability,
  isFieldNullable,
  isToOneCardinality,
  type ResolvedRelation,
  relationTargetName,
  resolveModelTableName,
  resolvePolymorphismInfo,
  resolvePrimaryKeyColumns,
  resolveRelationTargetColumns,
  resolveRowIdentityColumns,
} from '../collection-contract';
import type { DescribeCollectionRowsOptions } from '../collection-dispatch';
import {
  type CollectionTables,
  createCollectionTables,
  createStatementTables,
  requireVariantTable,
  variantColumnLabel,
} from '../collection-tables';
import { shorthandToWhereExpr } from '../filters';
import {
  countMutationWhere,
  type InsertConflict,
  type InsertConflictSkip,
  projectTableColumn,
  projectTableColumns,
  type VariantGuard,
} from '../mutation-statements';
import { ormError } from '../orm-errors';
import { buildPrimaryKeyJoinOn } from '../query-plan-source';
import {
  assertJunctionMetadataShape,
  assertJunctionPayloadWritable,
  hasThrough,
  type JunctionRelation,
  type JunctionRelationMutation,
  type ParsedMutationInput,
  type ParsedRelationMutation,
  parseMutationInput,
  partitionByOwnership,
  type RelatedCollection,
} from '../relation-mutations';
import { storageTableForContract } from '../storage-resolution';
import type { AliasedTable } from '../table-scope';
import type { MutationCreateInput, MutationUpdateInput, RelationMutation } from '../types';
import { type CollectionState, emptyState } from '../types';
import { hasCallerCondition, hasWriteCondition } from '../write-guards';
import { Assert } from './assert';
import {
  addDeleteAll,
  addDeleteFirst,
  addUpdateAll,
  addUpdateFirst,
  requireOnlyCollidingKey,
  sameRowColumnsOf,
  whereOf,
} from './collection-graphs';
import {
  type ConflictCall,
  type ResolvedConflict,
  requireRowsThatCanConflict,
  resolveConflict,
  variantInOwnTableOf,
} from './conflict-keys';
import type { ColumnMapping, NodeId } from './edge';
import {
  addInsert,
  allColumns,
  type Builder,
  deleteRows,
  findRows,
  insertRows,
  type JunctionFilter,
  type KeyFilter,
  type KeyFilters,
  type Model,
  type Returns,
  type Shape,
  selectAstOf,
  updateRows,
} from './model-statements';
import { Requires } from './requires';
import { Rows } from './rows';
import {
  createRowOf,
  modelOf,
  type OwnTableVariant,
  onTable,
  ownTableVariantOf,
  updateDefaultsOf,
  updatesNothing,
  updateValuesOf,
  variantCreateRowsOf,
  variantModelOf,
  withCreateDefaults,
} from './storage-rows';

type Mutation = RelationMutation<Contract<SqlStorage>, string>;
type CreateOrConnect = Extract<Mutation, { kind: 'create' | 'connect' }>;
type FilteredWrite = Extract<
  Mutation,
  { kind: 'updateAll' | 'deleteAll' | 'updateFirst' | 'deleteFirst' }
>;
type SingleRowWrite = Extract<Mutation, { kind: 'updateFirst' | 'deleteFirst' }>;

export interface ParentRow {
  readonly rowBeforeWrite: NodeId | undefined;
  readonly setValues: Readonly<Record<string, unknown>>;
}

export interface ParentWrite extends ParentRow {
  readonly node: NodeId;
}

export interface CreateOf {
  readonly keysFromParent: readonly KeyFilter[];
  readonly returns: Returns;
  readonly shape: Shape;
  readonly variantValue: string | undefined;
  /** Called with the node that inserts the row, to check it against the filter of the collection the create was called on. */
  readonly checkWritten?: ((written: NodeId) => void) | undefined;
}

interface NestedConflict {
  readonly conflict: InsertConflict;
  readonly relation: string;
}

export interface BeforeWrite {
  readonly keys: readonly KeyFilter[];
  readonly nullColumns: Readonly<Record<string, null>>;
  readonly unlinksAfterWrite: boolean;
}

export function addCreateWithRelations(
  b: Builder,
  model: Model,
  parent: ParentRow,
  parsed: ParsedMutationInput,
  createOf: CreateOf,
): NodeId {
  return insertWithRelations(b, model, parent, parsed, createOf, undefined, undefined);
}

function insertWithRelations(
  b: Builder,
  model: Model,
  parent: ParentRow,
  parsed: ParsedMutationInput,
  { keysFromParent, returns, shape, variantValue, checkWritten }: CreateOf,
  storageRow: Record<string, unknown> | undefined,
  nested: NestedConflict | undefined,
): NodeId {
  const relations = relationsOf(b, model, variantValue, parsed);
  for (const { relationMutations } of relations) {
    relationMutations.forEach(rejectUpdateOnly);
  }
  const keysBefore = relations.flatMap(
    ({ declaredBy, relationMutations }) =>
      addBeforeWrite(b, declaredBy, parent, relationMutations, variantValue).keys,
  );
  const row =
    storageRow ??
    createRowOf(
      b.context,
      model,
      variantValue,
      parsed.scalarData,
      undefined,
      'create',
      columnsFromRelations(b, model, variantValue, parsed, keysFromParent),
    );
  return insertRows(b, model, [row], {
    conflict: nested?.conflict,
    keys: [...keysFromParent, ...keysBefore],
    requires: keysFromParent.length === 0 ? parentRowRequired(parent) : [],
    owner: { operation: 'create', modelName: model.modelName },
    returns,
    shape,
    afterWrite: withCheck(afterWriteOf(b, model, parent, relations, nested), checkWritten),
  });
}

interface DeclaredRelations {
  readonly declaredBy: Model;
  readonly relationMutations: readonly ParsedRelationMutation[];
}

/** The relation mutations of a row stored in one table, with the model that declares the relations: the base model and, for a row of a variant, the variant. */
function relationsOf(
  { context }: Builder,
  model: Model,
  variantValue: string | undefined,
  { relationMutations, variantRelationMutations }: ParsedMutationInput,
): readonly DeclaredRelations[] {
  const ofModel = { declaredBy: model, relationMutations };
  return variantValue === undefined || variantRelationMutations.length === 0
    ? [ofModel]
    : [
        ofModel,
        {
          declaredBy: variantModelOf(context.contract, model, variantValue),
          relationMutations: variantRelationMutations,
        },
      ];
}

/** The columns of a new row of a variant that hold the key of another row: one that a callback of the variant's own relation creates or connects, or the parent of a nested create. */
function columnsFromRelations(
  { context }: Builder,
  model: Model,
  variantValue: string | undefined,
  { variantRelationMutations }: ParsedMutationInput,
  keysFromParent: readonly KeyFilter[],
): readonly string[] {
  if (variantValue === undefined) {
    return [];
  }
  const { contract } = context;
  const variant = variantModelOf(contract, model, variantValue);
  const fromCallbacks = partitionByOwnership(variantRelationMutations)
    .parentOwned.filter(({ mutations }) =>
      mutations.some(({ kind }) => kind === 'create' || kind === 'connect'),
    )
    .flatMap(({ relation }) => localColumnsOf(contract, variant, relation));
  const fromParent = keysFromParent.flatMap(({ columns }) => columns.map(([, { alias }]) => alias));
  return [...fromCallbacks, ...fromParent];
}

function withCheck(
  afterWrite: ((written: NodeId) => void) | undefined,
  checkWritten: ((written: NodeId) => void) | undefined,
): ((written: NodeId) => void) | undefined {
  if (checkWritten === undefined) {
    return afterWrite;
  }
  return (written) => {
    afterWrite?.(written);
    checkWritten(written);
  };
}

function afterWriteOf(
  b: Builder,
  model: Model,
  parent: ParentRow,
  relations: readonly DeclaredRelations[],
  nested: NestedConflict | undefined,
): ((written: NodeId) => void) | undefined {
  const afterRow = relations.filter(({ relationMutations }) => {
    const { childOwned, junctionOwned } = partitionByOwnership(relationMutations);
    return childOwned.length > 0 || junctionOwned.length > 0;
  });
  const guard =
    nested !== undefined && 'link' in nested.conflict ? nested.conflict.guard : undefined;
  if (afterRow.length === 0 && guard === undefined) {
    return undefined;
  }
  return (written) => {
    if (guard !== undefined && nested !== undefined) {
      addVariantCheck(b, model, written, nested.relation, guard);
    }
    for (const { declaredBy, relationMutations } of afterRow) {
      addAfterWrite(b, declaredBy, { ...parent, node: written }, relationMutations);
    }
  };
}

interface KeyWrite {
  readonly relation: string;
  readonly kind: 'connect' | 'create';
  readonly variantValue: string | undefined;
  /** Whether the relation is one of the row that holds the key, or of the row the key points to. */
  readonly from: 'key-holder' | 'key-target';
}

function discriminatorAdvice({ from, variantValue }: KeyWrite): string {
  if (from === 'key-target') {
    return variantValue === undefined
      ? 'Call variant(value) on the relation, with the key of the row being written as the value.'
      : `Call variant() with the key of the row being written, or make this write from the row whose key is "${variantValue}".`;
  }
  return variantValue === undefined
    ? 'Call variant(value) before the write, and link the row to the one whose key is that value.'
    : `Link the row to the one whose key is "${variantValue}", or leave the relation out: variant("${variantValue}") sets the discriminator.`;
}

/** Refuses a write of `keys`, the foreign keys a relation mutation gives rows of `model`, that would store another discriminator than the variant's. Without a variant, any key that holds the discriminator is refused, because the rows' variant is not known. When the row a key comes from is not written, as when `onConflict` skips it, no key is written and nothing is refused. */
function addDiscriminatorCheck(
  { graph, context }: Builder,
  model: Model,
  parent: ParentRow,
  keys: readonly KeyFilter[],
  write: KeyWrite,
): void {
  const { relation, kind, variantValue } = write;
  const polymorphism = resolvePolymorphismInfo(
    context.contract,
    model.namespaceId,
    model.modelName,
  );
  if (polymorphism === undefined) {
    return;
  }
  const { discriminatorColumn, discriminatorField: field } = polymorphism;
  for (const { from, columns } of keys) {
    const source = columns.find(([, target]) => target.alias === discriminatorColumn)?.[0];
    if (source === undefined) {
      continue;
    }
    const error = ormError(
      'ORM.FIELD_IMMUTABLE',
      variantValue === undefined
        ? `${kind}() on relation "${relation}" would set the discriminator "${field}" of model "${model.modelName}"`
        : `${kind}() on relation "${relation}" would set the discriminator "${field}" of model "${model.modelName}" to another value than "${variantValue}"`,
      {
        why: `The foreign key of "${relation}" holds the discriminator, so the row would become a row of another variant.`,
        nextActions: [{ kind: 'user-choice', label: discriminatorAdvice(write) }],
        meta: {
          model: model.modelName,
          field,
          relation,
          kind,
          ...ifDefined('variant', variantValue),
        },
      },
    );
    if (variantValue === undefined) {
      throw error;
    }
    graph.add(new Assert(error, { [source.alias]: variantValue }), {
      rows: new Rows(from, [[source, source]]),
      requires: [...parentRowRequired(parent), new Requires(from)],
    });
  }
}

function addVariantCheck(
  { graph, context }: Builder,
  model: Model,
  written: NodeId,
  relation: string,
  { column, value }: VariantGuard,
): void {
  const discriminator = projectTableColumn(context.contract, model.tables.root, column);
  graph.add(
    new Assert(
      ormError(
        'ORM.RELATION_ROW_MISSING',
        `create() nested mutation for relation "${relation}" found a row of another variant than "${value}" on its conflict key`,
        { meta: { kind: 'create', relation, variant: value } },
      ),
      { [column]: value },
    ),
    { rows: new Rows(written, [[discriminator, discriminator]]), requires: [] },
  );
}

function addLinkedCreates(
  b: Builder,
  related: Model,
  parent: ParentRow,
  name: string,
  relatedCollection: RelatedCollection,
  mutation: Extract<Mutation, { kind: 'create' }>,
  resolved: ResolvedConflict | undefined,
  data: readonly MutationCreateInput<Contract<SqlStorage>, string>[],
  link: (created: NodeId) => void,
): void {
  const rows = data.map((row) =>
    parseCreateInput(b, related, row, relatedCollection, mutation.variant),
  );
  const values = rows.map((row) =>
    createRowOf(
      b.context,
      related,
      mutation.variant,
      row.scalarData,
      undefined,
      'create',
      columnsFromRelations(b, related, mutation.variant, row, []),
    ),
  );
  const nested = conflictOf(b, related, name, [], resolved, rows, values, mutation.variant);
  rows.forEach((row, index) => {
    link(
      insertWithRelations(
        b,
        related,
        parent,
        row,
        { keysFromParent: [], returns: 'rows', shape: allColumns, variantValue: mutation.variant },
        values[index],
        nested,
      ),
    );
  });
}

export interface VariantCreate {
  readonly collection: DescribeCollectionRowsOptions;
  readonly ownTableVariant: OwnTableVariant;
  readonly operation: 'create' | 'createAll';
}

export interface VariantInserts {
  readonly base: NodeId;
  readonly variant: NodeId;
}

/** The keys a parent row gives the row of a variant with its own table, by the table that holds them. */
export interface KeysFromParent {
  readonly base: readonly KeyFilter[];
  readonly variant: readonly KeyFilter[];
}

export const noKeysFromParent: KeysFromParent = { base: [], variant: [] };

export function addVariantCreates(
  b: Builder,
  parent: ParentRow,
  { collection, ownTableVariant, operation }: VariantCreate,
  rows: readonly ParsedMutationInput[],
  keysFromParent: KeysFromParent,
  added: (inserts: VariantInserts) => void,
): void {
  const { contract } = b.context;
  assertReturningCapability(contract, `${operation}()`);
  for (const { relationMutations, variantRelationMutations } of rows) {
    [...relationMutations, ...variantRelationMutations].forEach(rejectUpdateOnly);
  }
  const model = modelOf(collection);
  const variantModel = variantModelOf(contract, model, ownTableVariant.variant.value);
  const { root } = model.tables;
  const variantTable = requireVariantTable(model.tables, ownTableVariant.variant.value);
  const keyColumns = resolvePrimaryKeyColumns(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
  );
  const baseKey = columnMappings(contract, root, keyColumns, variantTable, keyColumns);
  for (const row of variantCreateRowsOf(
    collection,
    ownTableVariant,
    variantTable,
    rows,
    operation,
    (row) =>
      columnsFromRelations(b, model, ownTableVariant.variant.value, row, keysFromParent.variant),
  )) {
    const { relationMutations, variantRelationMutations } = row;
    const { value } = ownTableVariant.variant;
    const before = addBeforeWrite(b, model, parent, relationMutations, value);
    const variantBefore = addBeforeWrite(b, variantModel, parent, variantRelationMutations, value);
    const base = addInsert(b, root, [row.base], {
      conflict: undefined,
      keys: [...keysFromParent.base, ...before.keys],
      junction: undefined,
      requires:
        keysFromParent.base.length === 0
          ? [
              ...parentRowRequired(parent),
              ...keysFromParent.variant.map(({ from }) => new Requires(from)),
            ]
          : [],
      owner: { operation, modelName: model.modelName },
    });
    const variant = addInsert(b, variantTable, [row.variant], {
      conflict: undefined,
      keys: [{ from: base, columns: baseKey }, ...keysFromParent.variant, ...variantBefore.keys],
      junction: undefined,
      requires: [],
      owner: { operation, modelName: ownTableVariant.variant.modelName },
    });
    added({ base, variant });
    addAfterWrite(b, model, { ...parent, node: base }, relationMutations);
    addAfterWrite(b, variantModel, { ...parent, node: variant }, variantRelationMutations);
  }
}

function addVariantInOwnTable(
  b: Builder,
  parent: ParentRow,
  { relation, relatedCollection }: Pick<ParsedRelationMutation, 'relation' | 'relatedCollection'>,
  { data, variant }: Extract<Mutation, { kind: 'create' }>,
  keysFromParent: (target: TargetSide) => readonly KeyFilter[],
  added: (inserted: NodeId, target: TargetSide) => void,
): boolean {
  if (variant === undefined) {
    return false;
  }
  const related = relatedCollection(relation);
  const { state } = related.state.variantValue === undefined ? related.variant(variant) : related;
  const collection = {
    context: b.context,
    state,
    modelName: relation.to,
    namespaceId: relation.toNamespace,
  };
  const ownTableVariant = ownTableVariantOf(collection);
  if (ownTableVariant === undefined) {
    return false;
  }
  const rows = data.map((row) =>
    parseCreateInput(b, modelOf(collection), row, relatedCollection, variant),
  );
  const target = targetSideOf(b.context.contract, relation, state.tables);
  const keys = keysFromParent(target);
  addVariantCreates(
    b,
    parent,
    { collection, ownTableVariant, operation: 'create' },
    rows,
    target.inOwnTable ? { base: [], variant: keys } : { base: keys, variant: [] },
    (inserts) => added(target.inOwnTable ? inserts.variant : inserts.base, target),
  );
  return true;
}

/** The side of a relation's join its target holds: the table with the join columns, which is the own table of a variant when the relation joins on the variant's own field. */
interface TargetSide {
  readonly table: AliasedTable;
  readonly columns: readonly string[];
  readonly inOwnTable: boolean;
}

function targetSideOf(
  contract: Contract<SqlStorage>,
  relation: ResolvedRelation,
  tables: Pick<CollectionTables, 'root' | 'variants'>,
): TargetSide {
  const { columns, ownTableOf } = resolveRelationTargetColumns(contract, relation);
  return ownTableOf === undefined
    ? { table: tables.root, columns, inOwnTable: false }
    : { table: requireVariantTable(tables, ownTableOf), columns, inOwnTable: true };
}

/** The mapping from the join columns of target rows a statement found to `toColumns`. A column of a variant's own table is read under a label of its own, because the root table can have a column of the same name. */
function fromFoundTarget(
  contract: Contract<SqlStorage>,
  { table, columns, inOwnTable }: TargetSide,
  to: AliasedTable,
  toColumns: readonly string[],
): ColumnMapping[] {
  const mappings = columnMappings(contract, table, columns, to, toColumns);
  return inOwnTable
    ? mappings.map(([source, target]) => [
        ProjectionItem.of(variantColumnLabel(table, source.alias), source.expr, source.codec),
        target,
      ])
    : mappings;
}

/** How rows of `holder`, whose `holderColumns` hold the relation's join values, select the target's rows by the root table's columns. A join on a variant's own table goes through that table to its base row. */
function selectingTarget(
  contract: Contract<SqlStorage>,
  relation: ResolvedRelation,
  tables: CollectionTables,
  holder: AliasedTable,
  holderColumns: readonly string[],
): Pick<JunctionFilter, 'joins' | 'targets'> {
  const { root } = tables;
  const target = targetSideOf(contract, relation, tables);
  if (!target.inOwnTable) {
    return {
      joins: [],
      targets: columnMappings(contract, holder, holderColumns, root, target.columns),
    };
  }
  const own = tables.scope.aliasTable(target.table.storage);
  const key = resolvePrimaryKeyColumns(contract, root.storage.namespaceId, root.storage.tableName);
  return {
    joins: [
      JoinAst.inner(
        own.tableSource(contract),
        AndExpr.of(
          target.columns.map((column, index) =>
            BinaryExpr.eq(
              own.column(column),
              holder.column(
                blindCast<string, 'the contract validator gives both sides of a join one length'>(
                  holderColumns[index],
                ),
              ),
            ),
          ),
        ),
      ),
    ],
    targets: columnMappings(contract, own, key, root, key),
  };
}

/** The condition on a variant's own table that its base row meets `where`. */
function ownRowsWhere(
  contract: Contract<SqlStorage>,
  { root }: CollectionTables,
  own: AliasedTable,
  where: AnyExpression | undefined,
): AnyExpression {
  const key = resolvePrimaryKeyColumns(contract, root.storage.namespaceId, root.storage.tableName);
  const rows = SelectAst.from(root.tableSource(contract)).withProjection(
    projectTableColumns(contract, root, key),
  );
  const keys = key.map((column) => own.column(column));
  const [only, ...others] = keys;
  return BinaryExpr.in(
    only !== undefined && others.length === 0 ? only : ListExpression.of(keys),
    SubqueryExpr.of(where === undefined ? rows : rows.withWhere(where)),
  );
}

export function addBeforeWrite(
  b: Builder,
  model: Model,
  parent: ParentRow,
  relationMutations: readonly ParsedRelationMutation[],
  variantValue: string | undefined,
): BeforeWrite {
  const { parentOwned, junctionOwned } = partitionByOwnership(relationMutations);
  for (const relationMutation of junctionOwned) {
    assertJunctionMetadataShape(relationMutation);
    assertJunctionPayloadWritable(relationMutation);
  }
  const keys: KeyFilter[] = [];
  const nullColumns: Record<string, null> = {};
  let unlinksAfterWrite = false;
  for (const relationMutation of relationMutations) {
    rejectFilteredWriteOnToOne(relationMutation);
    rejectWriteWithoutCondition(b.context.contract, relationMutation);
  }
  for (const relationMutation of parentOwned) {
    for (const mutation of relationMutation.mutations) {
      if (mutation.kind === 'deleteFirst') {
        rejectNullOnRequiredKey(
          b.context.contract,
          mutation.kind,
          relationMutation.name,
          model,
          relationMutation.relation.on.localFields,
        );
        unlinksAfterWrite = true;
        continue;
      }
      if (isFilteredWrite(mutation)) {
        continue;
      }
      if (mutation.kind === 'disconnect') {
        rejectNullOnRequiredKey(
          b.context.contract,
          mutation.kind,
          relationMutation.name,
          model,
          relationMutation.relation.on.localFields,
        );
        if (disconnectsNothing(mutation)) {
          continue;
        }
        if (isConditionalUnlink(mutation)) {
          unlinksAfterWrite = true;
          continue;
        }
        for (const column of localColumnsOf(b.context.contract, model, relationMutation.relation)) {
          nullColumns[column] = null;
        }
      } else {
        const ownKeys = addParentOwned(b, model, parent, relationMutation, mutation);
        addDiscriminatorCheck(b, model, parent, ownKeys, {
          relation: relationMutation.name,
          kind: mutation.kind,
          variantValue,
          from: 'key-holder',
        });
        keys.push(...ownKeys);
      }
    }
  }
  return { keys, nullColumns, unlinksAfterWrite };
}

export function addAfterWrite(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  relationMutations: readonly ParsedRelationMutation[],
): void {
  const { parentOwned, childOwned, junctionOwned } = partitionByOwnership(relationMutations);
  for (const relationMutation of parentOwned) {
    for (const mutation of relationMutation.mutations) {
      if (
        mutation.kind === 'disconnect' &&
        !disconnectsNothing(mutation) &&
        isConditionalUnlink(mutation)
      ) {
        addConditionalUnlink(b, model, parent, relationMutation, mutation);
      } else if (mutation.kind === 'updateFirst' || mutation.kind === 'deleteFirst') {
        addLinkedRowWrite(b, model, parent, relationMutation, mutation);
      }
    }
  }
  for (const relationMutation of childOwned) {
    for (const mutation of relationMutation.mutations) {
      addChildOwned(b, model, parent, relationMutation, mutation);
    }
  }
  for (const relationMutation of junctionOwned) {
    for (const mutation of relationMutation.mutations) {
      addJunctionOwned(b, model, parent, relationMutation, mutation);
    }
  }
}

export function rejectForeignKeyWithRelationMutation(
  data: Readonly<Record<string, unknown>>,
  relationMutations: readonly ParsedRelationMutation[],
): void {
  for (const { name, relation } of partitionByOwnership(relationMutations).parentOwned) {
    const fields = relation.on.localFields.filter(
      (field) => Object.hasOwn(data, field) && data[field] !== undefined,
    );
    if (fields.length > 0) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `updateFirst() data sets ${fields.map((field) => `"${field}"`).join(', ')}, the foreign key of relation "${name}", and also has a callback on "${name}"; set the foreign key or use the callback`,
        { meta: { relation: name, problem: 'foreign-key-with-relation-mutation', fields } },
      );
    }
  }
}

function rejectUpdateOnly({ name, mutations }: ParsedRelationMutation): void {
  for (const { kind } of mutations) {
    if (kind !== 'create' && kind !== 'connect') {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${kind}() is only supported in updateFirst() nested mutations`,
        { meta: { kind, relation: name } },
      );
    }
  }
}

function isConditionalUnlink(mutation: Extract<Mutation, { kind: 'disconnect' }>): boolean {
  return mutation.state !== undefined || mutation.criteria !== undefined;
}

function disconnectsNothing(mutation: Extract<Mutation, { kind: 'disconnect' }>): boolean {
  return mutation.criteria !== undefined && mutation.criteria.length === 0;
}

function addConditionalUnlink(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  { name, relation }: ParsedRelationMutation,
  mutation: Extract<Mutation, { kind: 'disconnect' }>,
): void {
  const { context } = b;
  const { contract } = context;
  const related = relatedModel(contract, relation, mutation.state);
  const localColumns = localColumnsOf(contract, model, relation);
  const keys = projectTableColumns(contract, model.tables.root, localColumns).map(
    ({ expr }) => expr,
  );
  const [only, ...others] = keys;
  const linked = only !== undefined && others.length === 0 ? only : ListExpression.of(keys);
  const { root } = related.tables;
  const targetSide = targetSideOf(contract, relation, related.tables);
  const rootKey = targetSide.inOwnTable
    ? resolvePrimaryKeyColumns(contract, root.storage.namespaceId, root.storage.tableName)
    : [];
  const fromTargets = SelectAst.from(root.tableSource(contract)).withProjection(
    projectTableColumns(contract, targetSide.table, targetSide.columns),
  );
  const target = targetSide.inOwnTable
    ? fromTargets.withJoins([
        JoinAst.inner(
          targetSide.table.tableSource(contract),
          buildPrimaryKeyJoinOn(root, targetSide.table, rootKey),
        ),
      ])
    : fromTargets;
  const { criteria } = mutation;
  const wheres =
    criteria === undefined
      ? [variantWhere(contract, mutation.state, undefined)]
      : criteria.map((criterion) => requiredCriterion(context, related, name, mutation, criterion));
  const nulls = Object.fromEntries(localColumns.map((column) => [column, null]));
  const unlink = {
    ...nulls,
    ...updateDefaultsOf(context, model, { ...parent.setValues, ...nulls }),
  };
  for (const where of wheres) {
    updateRows(b, model, unlink, {
      where: BinaryExpr.in(
        linked,
        SubqueryExpr.of(where === undefined ? target : target.withWhere(where)),
      ),
      filters: [{ from: parent.node, columns: sameRowColumnsOf(contract, model.tables.root) }],
      links: [],
      payloads: [],
      owner: { operation: 'updateFirst', modelName: model.modelName },
      returns: 'count',
      shape: allColumns,
      afterWrite: undefined,
    });
  }
}

export function rejectNullOnRequiredKey(
  contract: Contract<SqlStorage>,
  kind: Mutation['kind'],
  name: string,
  holder: Pick<Model, 'namespaceId' | 'modelName'>,
  keyFields: readonly string[],
): void {
  const fields = getModelFields(contract, holder.namespaceId, holder.modelName);
  const required = keyFields.filter((field) => {
    const mapped = Object.hasOwn(fields, field) ? fields[field] : undefined;
    const column =
      mapped &&
      storageTableForContract(contract, mapped.namespaceId, mapped.table).columns[mapped.column];
    return (
      column !== undefined &&
      !isFieldNullable(contract, holder.namespaceId, holder.modelName, field, column)
    );
  });
  if (required.length === 0) {
    return;
  }
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `${kind}() nested mutation for relation "${name}" cannot set ${required.map((field) => `"${field}"`).join(', ')} of model "${holder.modelName}" to null, because the foreign key is required`,
    {
      meta: {
        kind,
        relation: name,
        reason: 'required-foreign-key',
        model: holder.modelName,
        fields: required,
      },
    },
  );
}

function isFilteredWrite(mutation: Mutation): mutation is FilteredWrite {
  return (
    mutation.kind === 'updateAll' ||
    mutation.kind === 'deleteAll' ||
    mutation.kind === 'updateFirst' ||
    mutation.kind === 'deleteFirst'
  );
}

function isSingleRowWrite(mutation: Mutation): mutation is SingleRowWrite {
  return mutation.kind === 'updateFirst' || mutation.kind === 'deleteFirst';
}

function rejectWriteWithoutCondition(
  contract: Contract<SqlStorage>,
  { name, relation, mutations }: ParsedRelationMutation,
): void {
  if (isToOneCardinality(relation.cardinality)) {
    return;
  }
  const model = relationTargetName(contract, relation);
  for (const mutation of mutations.filter(isFilteredWrite)) {
    const { kind, state } = mutation;
    const meta = { model, method: kind, relation: name };
    if (isSingleRowWrite(mutation)) {
      if (hasCallerCondition(state)) {
        continue;
      }
      throw ormError(
        'ORM.WHERE_MISSING',
        `Cannot ${kind} ${model} through the relation ${name}: it has no filter`,
        {
          why: `${name} holds many rows, and ${kind} changes one of them. A nested write has no order, so only a condition can choose which; without one, it would change an arbitrary row.${state.variantFilter === undefined ? '' : ' A variant names a kind of row, and does not count as a condition.'}`,
          nextActions: [
            {
              kind: 'user-choice',
              label: `Call where with a condition that names the related row to change, such as where({ id }), before ${kind}. where(all()) names no row.`,
            },
          ],
          meta,
        },
      );
    }
    if (!state.whereCalled || hasWriteCondition(state)) {
      continue;
    }
    throw ormError(
      'ORM.WHERE_MISSING',
      `Cannot ${kind} ${model} through the relation ${name}: its where has no conditions`,
      {
        why: `A where with no conditions is most likely a filter that came out empty. Without a where, ${kind} changes every row related to this one.`,
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Add a condition to the where. To change every related row, remove the where.',
          },
        ],
        meta,
      },
    );
  }
}

function addLinkedRowWrite(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  { relation }: ParsedRelationMutation,
  mutation: SingleRowWrite,
): void {
  const { context } = b;
  const { contract } = context;
  const related = {
    context,
    state: mutation.state,
    modelName: relation.to,
    namespaceId: relation.toNamespace,
  };
  const localColumns = localColumnsOf(contract, model, relation);
  const target = targetSideOf(contract, relation, mutation.state.tables);
  if (mutation.kind === 'deleteFirst') {
    addDeleteFirst(
      b,
      related,
      throughUpdatedParent(contract, model, parent, relation, mutation.state.tables),
      (found) => {
        const nulls = Object.fromEntries(localColumns.map((column) => [column, null]));
        updateRows(
          b,
          model,
          { ...nulls, ...updateDefaultsOf(context, model, { ...parent.setValues, ...nulls }) },
          {
            where: undefined,
            filters: [
              { from: parent.node, columns: sameRowColumnsOf(contract, model.tables.root) },
              {
                from: found,
                columns: fromFoundTarget(contract, target, model.tables.root, localColumns),
              },
            ],
            links: [],
            payloads: [],
            owner: { operation: 'updateFirst', modelName: model.modelName },
            returns: 'count',
            shape: allColumns,
            afterWrite: undefined,
          },
        );
      },
    );
    return;
  }
  const set = updateValuesOf(related, mutation.data);
  if (!updatesNothing(set)) {
    addUpdateFirst(
      b,
      related,
      set,
      throughUpdatedParent(contract, model, parent, relation, mutation.state.tables),
    );
  }
}

function throughUpdatedParent(
  contract: Contract<SqlStorage>,
  model: Model,
  parent: ParentWrite,
  relation: ResolvedRelation,
  tables: CollectionTables,
): KeyFilters {
  const parentTable = model.tables.root;
  const { namespaceId, tableName } = parentTable.storage;
  const keyColumns = resolveRowIdentityColumns(contract, namespaceId, tableName);
  const updated = tables.scope.aliasTable({ namespaceId, tableName });
  return {
    filters: [],
    links: [
      {
        from: parent.node,
        columns: columnMappings(contract, parentTable, keyColumns, updated, keyColumns),
        junction: updated.tableSource(contract),
        ...selectingTarget(
          contract,
          relation,
          tables,
          updated,
          localColumnsOf(contract, model, relation),
        ),
      },
    ],
  };
}

function rejectFilteredWriteOnToOne({ name, relation, mutations }: ParsedRelationMutation): void {
  const filtered = mutations.find(
    (mutation) => mutation.kind === 'updateAll' || mutation.kind === 'deleteAll',
  );
  if (
    filtered !== undefined &&
    (relation.cardinality === 'N:1' || relation.cardinality === '1:1')
  ) {
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `${filtered.kind}() nested mutation for relation "${name}" is only supported on to-many relations`,
      { meta: { kind: filtered.kind, relation: name, reason: 'to-one-relation' } },
    );
  }
}

function addParentOwned(
  b: Builder,
  model: Model,
  parent: ParentRow,
  { name, relation, relatedCollection }: ParsedRelationMutation,
  mutation: CreateOrConnect,
): KeyFilter[] {
  const { contract } = b.context;
  const related = relatedModel(contract, relation, variantOf(mutation));
  const localColumns = localColumnsOf(contract, model, relation);
  if (mutation.kind === 'create') {
    const [row] = mutation.data;
    if (row === undefined) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `create() nested mutation for relation "${name}" requires data`,
        { meta: { kind: 'create', relation: name, problem: 'missing-data' } },
      );
    }
    const resolved = nestedConflictOf(b, name, relation, mutation);
    const keys: KeyFilter[] = [];
    const added = (from: NodeId, { table, columns }: TargetSide) =>
      keys.push({
        from,
        columns: columnMappings(contract, table, columns, model.tables.root, localColumns),
      });
    if (
      addVariantInOwnTable(
        b,
        parent,
        { relation, relatedCollection },
        { ...mutation, data: [row] },
        () => [],
        added,
      )
    ) {
      return keys;
    }
    const target = targetSideOf(contract, relation, related.tables);
    addLinkedCreates(
      b,
      related,
      parent,
      name,
      relatedCollection,
      mutation,
      resolved,
      [row],
      (created) => added(created, target),
    );
    return keys;
  }
  const [criterion] = mutation.criteria;
  if (criterion === undefined) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `connect() nested mutation for relation "${name}" requires criterion`,
      { meta: { kind: 'connect', relation: name, problem: 'missing-criterion' } },
    );
  }
  const columns = fromFoundTarget(
    contract,
    targetSideOf(contract, relation, related.tables),
    model.tables.root,
    localColumns,
  );
  return [
    {
      from: addFindAndAssert(b, parent, { name, relation }, mutation, criterion, columns),
      columns,
    },
  ];
}

function addChildOwned(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  { name, relation, relatedCollection }: ParsedRelationMutation,
  mutation: Mutation,
): void {
  const { context } = b;
  const { contract } = context;
  if (isFilteredWrite(mutation)) {
    addFilteredWrite(b, model, parent, name, relation, mutation);
    return;
  }
  const localColumns = localColumnsOf(contract, model, relation);
  const fromParentTo = ({ table, columns }: TargetSide) =>
    columnMappings(contract, model.tables.root, localColumns, table, columns);
  const writesRows =
    mutation.kind === 'create' ? mutation.data.length > 0 : mutation.criteria?.length !== 0;
  const checkDiscriminator = (
    target: TargetSide,
    keys: readonly KeyFilter[],
    variantValue: string | undefined,
  ) => {
    if (target.inOwnTable || !writesRows) {
      return;
    }
    addDiscriminatorCheck(b, relatedModel(contract, relation, undefined), parent, keys, {
      relation: name,
      kind: mutation.kind === 'create' ? 'create' : 'connect',
      variantValue,
      from: 'key-target',
    });
  };
  if (mutation.kind === 'create') {
    const resolved = nestedConflictOf(b, name, relation, mutation);
    if (
      addVariantInOwnTable(
        b,
        parent,
        { relation, relatedCollection },
        mutation,
        (target) => {
          const keys = [{ from: parent.node, columns: fromParentTo(target) }];
          checkDiscriminator(target, keys, mutation.variant);
          return keys;
        },
        () => undefined,
      )
    ) {
      return;
    }
    const related = relatedModel(contract, relation, undefined);
    const target = targetSideOf(contract, relation, related.tables);
    const keys = [{ from: parent.node, columns: fromParentTo(target) }];
    const variantValue = mutation.variant;
    checkDiscriminator(target, keys, variantValue);
    const rows = mutation.data.map((row) =>
      parseCreateInput(b, related, row, relatedCollection, mutation.variant),
    );
    const values = rows.map((row) =>
      createRowOf(
        context,
        related,
        variantValue,
        row.scalarData,
        undefined,
        'create',
        columnsFromRelations(b, related, variantValue, row, keys),
      ),
    );
    const nested = conflictOf(
      b,
      related,
      name,
      target.columns,
      resolved,
      rows,
      values,
      variantValue,
    );
    if ((nested !== undefined && 'link' in nested.conflict) || rows.some(hasRelationMutations)) {
      rows.forEach((row, index) => {
        insertWithRelations(
          b,
          related,
          parent,
          row,
          { keysFromParent: keys, returns: 'count', shape: allColumns, variantValue },
          values[index],
          nested,
        );
      });
      return;
    }
    insertRows(b, related, values, {
      conflict: nested?.conflict,
      keys,
      requires: [],
      owner: { operation: 'create', modelName: related.modelName },
      returns: 'count',
      shape: allColumns,
      afterWrite: undefined,
    });
    return;
  }
  const related = relatedModel(contract, relation, variantOf(mutation));
  const target = targetSideOf(contract, relation, related.tables);
  const fromParent = fromParentTo(target);
  const written = target.inOwnTable ? onTable(related, target.table) : related;
  const writtenWhere = (where: AnyExpression | undefined) =>
    target.inOwnTable ? ownRowsWhere(contract, related.tables, target.table, where) : where;
  if (mutation.kind === 'connect') {
    checkDiscriminator(
      target,
      [{ from: parent.node, columns: fromParent }],
      mutation.state?.variantValue,
    );
    for (const criterion of mutation.criteria) {
      updateRows(
        b,
        written,
        {},
        {
          where: writtenWhere(requiredCriterion(context, related, name, mutation, criterion)),
          filters: [],
          links: [],
          payloads: [{ from: parent.node, columns: fromParent }],
          owner: { operation: 'updateFirst', modelName: related.modelName },
          returns: 'count',
          shape: allColumns,
          afterWrite: undefined,
        },
      );
    }
    return;
  }
  const [namespaceId, modelName] = addressedModel(
    contract,
    relation.toNamespace,
    relation.to,
    relation.toVariantValue,
  );
  rejectNullOnRequiredKey(
    contract,
    mutation.kind,
    name,
    { namespaceId, modelName },
    relation.on.targetFields,
  );
  const unlink = Object.fromEntries(target.columns.map((column) => [column, null]));
  const { criteria } = mutation;
  const wheres =
    criteria === undefined
      ? [variantWhere(contract, mutation.state, undefined)]
      : criteria.map((criterion) => requiredCriterion(context, related, name, mutation, criterion));
  for (const where of wheres) {
    updateRows(b, written, unlink, {
      where: writtenWhere(where),
      filters: [{ from: parent.node, columns: fromParent }],
      links: [],
      payloads: [],
      owner: { operation: 'updateFirst', modelName: related.modelName },
      returns: 'count',
      shape: allColumns,
      afterWrite: undefined,
    });
  }
}

function addJunctionOwned(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  { name, relation, relatedCollection }: JunctionRelationMutation,
  mutation: Mutation,
): void {
  const { context } = b;
  const { contract } = context;
  const { through } = relation;
  const junction = createStatementTables({
    namespaceId: through.namespaceId,
    tableName: through.table,
  });
  const fromParent = columnMappings(
    contract,
    model.tables.root,
    localColumnsOf(contract, model, relation),
    junction.root,
    through.parentColumns,
  );
  if (isFilteredWrite(mutation)) {
    addFilteredWrite(b, model, parent, name, relation, mutation);
    return;
  }
  const related = relatedModel(contract, relation, variantOf(mutation));
  const fromInserted = ({ table, columns }: TargetSide) =>
    columnMappings(contract, table, columns, junction.root, through.childColumns);
  const addLink = (
    target: NodeId,
    fromTarget: readonly ColumnMapping[],
    conflict: InsertConflictSkip | undefined,
  ) => {
    const values = withCreateDefaults(context, through.namespaceId, through.table, {}, undefined);
    addInsert(b, junction.root, [values], {
      conflict,
      keys: [
        { from: parent.node, columns: fromParent },
        { from: target, columns: fromTarget },
      ],
      junction: { relation: name, junction: through.table },
      requires: [],
      owner: { operation: 'create', modelName: model.modelName },
    });
  };

  if (mutation.kind === 'create') {
    const resolved = nestedConflictOf(b, name, relation, mutation);
    if (
      addVariantInOwnTable(
        b,
        parent,
        { relation, relatedCollection },
        mutation,
        () => [],
        (inserted, target) => addLink(inserted, fromInserted(target), undefined),
      )
    ) {
      return;
    }
    const fromCreated = fromInserted(targetSideOf(contract, relation, related.tables));
    const conflict = resolved === undefined ? undefined : linkKeyConflict(contract, relation);
    addLinkedCreates(
      b,
      related,
      parent,
      name,
      relatedCollection,
      mutation,
      resolved,
      mutation.data,
      (created) => addLink(created, fromCreated, conflict),
    );
    return;
  }
  const fromTarget = fromFoundTarget(
    contract,
    targetSideOf(contract, relation, related.tables),
    junction.root,
    through.childColumns,
  );
  if (mutation.kind === 'connect') {
    const conflict = linkKeyConflict(contract, relation);
    for (const criterion of mutation.criteria) {
      addLink(
        addFindAndAssert(b, parent, { name, relation }, mutation, criterion, fromTarget),
        fromTarget,
        conflict,
      );
    }
    return;
  }
  const criteria = mutation.criteria ?? [];
  if (criteria.length === 0) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `disconnect() nested mutation for relation "${name}" requires criterion`,
      { meta: { kind: 'disconnect', relation: name, problem: 'missing-criterion' } },
    );
  }
  for (const criterion of criteria) {
    const target = addFindAndAssert(b, parent, { name, relation }, mutation, criterion, fromTarget);
    deleteRows(b, junction, {
      where: undefined,
      filters: [
        { from: parent.node, columns: fromParent },
        { from: target, columns: fromTarget },
      ],
      links: [],
    });
  }
}

function addFilteredWrite(
  b: Builder,
  model: Model,
  parent: ParentWrite,
  name: string,
  relation: ResolvedRelation,
  mutation: FilteredWrite,
): void {
  const related = {
    context: b.context,
    state: mutation.state,
    modelName: relation.to,
    namespaceId: relation.toNamespace,
  };
  const keyFilters = keyFiltersOf(
    b.context.contract,
    model,
    relation,
    related.state.tables,
    parent.node,
  );
  if (mutation.kind === 'deleteAll') {
    addDeleteAll(b, related, keyFilters, whereOf(related));
    return;
  }
  if (mutation.kind === 'deleteFirst') {
    addDeleteFirst(b, related, keyFilters);
    return;
  }
  const set = updateValuesOf(related, mutation.data);
  const target = targetSideOf(b.context.contract, relation, related.state.tables);
  const linkFields = relation.through === undefined ? relation.on.targetFields : [];
  const linking = linkFields.filter((_, index) =>
    Object.hasOwn(target.inOwnTable ? set.variant : set.base, target.columns[index] ?? ''),
  );
  if (linking.length > 0) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `${mutation.kind}() nested mutation for relation "${name}" cannot set ${linking.map((field) => `"${field}"`).join(', ')}, which links the related rows to their parent`,
      {
        meta: {
          kind: mutation.kind,
          relation: name,
          problem: 'parent-link-column',
          fields: linking,
        },
      },
    );
  }
  if (updatesNothing(set)) {
    return;
  }
  if (mutation.kind === 'updateFirst') {
    addUpdateFirst(b, related, set, keyFilters);
    return;
  }
  addUpdateAll(b, related, set, keyFilters, 'count', whereOf(related));
}

function keyFiltersOf(
  contract: Contract<SqlStorage>,
  model: Model,
  relation: ResolvedRelation,
  tables: CollectionTables,
  parent: NodeId,
): KeyFilters {
  const localColumns = localColumnsOf(contract, model, relation);
  const target = targetSideOf(contract, relation, tables);
  const { through } = relation;
  if (through === undefined && !target.inOwnTable) {
    const columns = columnMappings(
      contract,
      model.tables.root,
      localColumns,
      target.table,
      target.columns,
    );
    return { filters: [{ from: parent, columns }], links: [] };
  }
  if (through === undefined) {
    const { root, scope } = tables;
    const own = scope.aliasTable(target.table.storage);
    const key = resolvePrimaryKeyColumns(
      contract,
      root.storage.namespaceId,
      root.storage.tableName,
    );
    return {
      filters: [],
      links: [
        {
          from: parent,
          columns: columnMappings(contract, model.tables.root, localColumns, own, target.columns),
          junction: own.tableSource(contract),
          targets: columnMappings(contract, own, key, root, key),
        },
      ],
    };
  }
  const links = tables.scope.aliasTable({
    namespaceId: through.namespaceId,
    tableName: through.table,
  });
  return {
    filters: [],
    links: [
      {
        from: parent,
        columns: columnMappings(
          contract,
          model.tables.root,
          localColumns,
          links,
          through.parentColumns,
        ),
        junction: links.tableSource(contract),
        ...selectingTarget(contract, relation, tables, links, through.childColumns),
      },
    ],
  };
}

function hasRelationMutations({
  relationMutations,
  variantRelationMutations,
}: ParsedMutationInput): boolean {
  return relationMutations.length > 0 || variantRelationMutations.length > 0;
}

function rejectParentHeldInConflictRow(
  name: string,
  onConflict: ResolvedConflict['onConflict'],
  { relationMutations, variantRelationMutations }: ParsedMutationInput,
): void {
  const { parentOwned } = partitionByOwnership([...relationMutations, ...variantRelationMutations]);
  for (const { name: nested, mutations } of parentOwned) {
    const mutation = mutations.find(({ kind }) => kind === 'create' || kind === 'connect');
    if (mutation === undefined) {
      continue;
    }
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `create() nested mutation for relation "${name}" cannot take a callback on relation "${nested}" in a row with onConflict "${onConflict}", because the foreign key of "${nested}" is on the row and the callback would write before the database decides whether the row conflicts`,
      {
        meta: {
          kind: 'create',
          relation: name,
          reason: 'parent-held-relation-in-conflict-row',
          nestedRelation: nested,
          nestedKind: mutation.kind,
        },
      },
    );
  }
}

function nestedCall(name: string, modelName: string): ConflictCall {
  return {
    action: `create() nested mutation for relation "${name}"`,
    modelName,
    meta: { kind: 'create', relation: name },
  };
}

function nestedConflictOf(
  b: Builder,
  name: string,
  relation: ResolvedRelation,
  { options, variant }: Extract<Mutation, { kind: 'create' }>,
): ResolvedConflict | undefined {
  if (options === undefined) {
    return undefined;
  }
  const { contract } = b.context;
  const { to, toNamespace, toVariantValue } = relation;
  const variantValue = variant ?? toVariantValue;
  const [namespaceId, modelName] = addressedModel(contract, toNamespace, to, variantValue);
  const resolved = resolveConflict(
    contract,
    nestedCall(name, modelName),
    namespaceId,
    options,
    ['skip', 'connect'],
    variantInOwnTableOf(contract, toNamespace, to, variantValue),
  );
  if (resolved.onConflict === 'skip') {
    const reason = hasThrough(relation)
      ? 'many-to-many-relation'
      : relation.cardinality === 'N:1' || relation.cardinality === '1:1'
        ? 'to-one-relation'
        : undefined;
    if (reason !== undefined) {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `create() nested mutation for relation "${name}" supports onConflict "skip" only on one-to-many relations`,
        { meta: { kind: 'create', relation: name, reason } },
      );
    }
  }
  return resolved;
}

function conflictOf(
  b: Builder,
  model: Model,
  name: string,
  parentLinkColumns: readonly string[],
  resolved: ResolvedConflict | undefined,
  rows: readonly ParsedMutationInput[],
  values: readonly Readonly<Record<string, unknown>>[],
  variantValue: string | undefined,
): NestedConflict | undefined {
  if (resolved === undefined) {
    return undefined;
  }
  const { context } = b;
  const { contract } = context;
  const call = nestedCall(name, model.modelName);
  for (const row of rows) {
    rejectParentHeldInConflictRow(name, resolved.onConflict, row);
  }
  const [connectColumns = []] = requireRowsThatCanConflict(
    contract,
    call,
    model.tables.root.storage,
    resolved,
    values,
    () => parentLinkColumns,
  );
  if (resolved.onConflict === 'skip') {
    return { conflict: { columns: resolved.columns }, relation: name };
  }
  const targeted = hasContractCapability(contract, 'db.insertOnConflictTarget');
  if (!targeted) {
    for (const value of values) {
      requireOnlyCollidingKey(context, model, value, connectColumns, call.action);
    }
  }
  return {
    conflict: {
      columns: connectColumns,
      targeted,
      link: parentLinkColumns,
      guard: variantGuardOf(contract, model, variantValue),
    },
    relation: name,
  };
}

function variantGuardOf(
  contract: Contract<SqlStorage>,
  { namespaceId, modelName }: Model,
  variantValue: string | undefined,
): VariantGuard | undefined {
  const discriminator =
    variantValue === undefined
      ? undefined
      : resolvePolymorphismInfo(contract, namespaceId, modelName)?.discriminatorColumn;
  return discriminator === undefined || variantValue === undefined
    ? undefined
    : { column: discriminator, value: variantValue };
}

function addFindAndAssert(
  b: Builder,
  parent: ParentRow,
  { name, relation }: Pick<ParsedRelationMutation, 'name' | 'relation'>,
  mutation: Extract<Mutation, { kind: 'connect' | 'disconnect' }>,
  criterion: Readonly<Record<string, unknown>>,
  columns: readonly ColumnMapping[],
): NodeId {
  const { graph, context } = b;
  const { kind } = mutation;
  const related = relatedModel(context.contract, relation, mutation.state);
  const where = requiredCriterion(context, related, name, mutation, criterion);
  const withVariants =
    mutation.state === undefined
      ? {
          ...related,
          tables: createCollectionTables(context.contract, related.namespaceId, related.modelName),
        }
      : related;
  const find = findRows(
    b,
    selectAstOf(
      context,
      withVariants,
      { ...emptyState(withVariants.tables), filters: [where], limit: 1 },
      'selection',
    ),
    { filter: [], requires: parentRowRequired(parent) },
  );
  graph.add(
    new Assert(
      ormError(
        'ORM.RELATION_ROW_MISSING',
        `${kind}() nested mutation for relation "${name}" did not find a matching row`,
        { meta: { kind, relation: name } },
      ),
    ),
    {
      rows: new Rows(
        find,
        columns.map(([source]) => [source, source]),
      ),
      requires: parentRowRequired(parent),
    },
  );
  return find;
}

function requiredCriterion(
  context: ExecutionContext,
  model: Model,
  name: string,
  { kind, state: variant }: Extract<Mutation, { kind: 'connect' | 'disconnect' }>,
  criterion: Readonly<Record<string, unknown>>,
): AnyExpression {
  const where = shorthandToWhereExpr(
    context,
    model.namespaceId,
    model.modelName,
    castAs<MutationUpdateInput<Contract<SqlStorage>, string>>(criterion),
    model.tables,
    kind,
    variant?.variantValue,
  );
  if (where === undefined) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `${kind}() nested mutation for relation "${name}" requires non-empty criterion`,
      { meta: { kind, relation: name, problem: 'empty-criterion' } },
    );
  }
  return variantWhere(context.contract, variant, where) ?? where;
}

function variantOf(mutation: Mutation): CollectionState | undefined {
  return mutation.kind === 'connect' || mutation.kind === 'disconnect' ? mutation.state : undefined;
}

function variantWhere(
  contract: Contract<SqlStorage>,
  variant: CollectionState | undefined,
  where: AnyExpression | undefined,
): AnyExpression | undefined {
  if (variant === undefined) {
    return where;
  }
  const { tables, filters, variantValue } = variant;
  return countMutationWhere(
    contract,
    tables,
    where === undefined ? filters : [...filters, where],
    variantValue,
  );
}

function parentRowRequired({ rowBeforeWrite }: ParentRow): Requires[] {
  return rowBeforeWrite === undefined ? [] : [new Requires(rowBeforeWrite)];
}

function linkKeyConflict(
  contract: Contract<SqlStorage>,
  relation: JunctionRelation,
): InsertConflictSkip | undefined {
  const { through } = relation;
  const linkColumns = new Set([...through.parentColumns, ...through.childColumns]);
  const table = storageTableForContract(contract, through.namespaceId, through.table);
  const keys = [
    ...(table.primaryKey === undefined ? [] : [table.primaryKey.columns]),
    ...table.uniques.map((unique) => unique.columns),
  ];
  const key = keys.find(
    (columns) =>
      columns.length === linkColumns.size && columns.every((column) => linkColumns.has(column)),
  );
  return key === undefined ? undefined : { columns: key };
}

function relatedModel(
  contract: Contract<SqlStorage>,
  relation: ResolvedRelation,
  variant: CollectionState | undefined,
): Model {
  if (variant !== undefined) {
    return { namespaceId: relation.toNamespace, modelName: relation.to, tables: variant.tables };
  }
  return {
    namespaceId: relation.toNamespace,
    modelName: relation.to,
    tables: createStatementTables({
      namespaceId: relation.toNamespace,
      tableName: resolveModelTableName(contract, relation.toNamespace, relation.to),
    }),
  };
}

function localColumnsOf(
  contract: Contract<SqlStorage>,
  model: Model,
  relation: ResolvedRelation,
): string[] {
  return relation.on.localFields.map((field) =>
    columnOfContractField(contract, model.namespaceId, model.modelName, field),
  );
}

function parseCreateInput(
  b: Builder,
  model: Model,
  row: MutationCreateInput<Contract<SqlStorage>, string>,
  relatedCollection: RelatedCollection,
  variantValue: string | undefined,
): ParsedMutationInput {
  return parseMutationInput(
    b.context.contract,
    model.namespaceId,
    model.modelName,
    row,
    relatedCollection,
    variantValue,
  );
}

function columnMappings(
  contract: Contract<SqlStorage>,
  from: AliasedTable,
  fromColumns: readonly string[],
  to: AliasedTable,
  toColumns: readonly string[],
): ColumnMapping[] {
  return fromColumns.map((column, index) => [
    projectTableColumn(contract, from, column),
    projectTableColumn(
      contract,
      to,
      blindCast<
        string,
        'the contract validator and assertJunctionMetadataShape give both column lists of a relation one length'
      >(toColumns[index]),
    ),
  ]);
}
