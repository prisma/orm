import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyExpression, ColumnRef } from '@internal/sql-relational-core/ast';
import {
  getOwnRequiredFields,
  type PolymorphismVariantInfo,
  type ResolvedRelation,
  resolvePolymorphismInfo,
} from './collection-contract';
import { ormError } from './orm-errors';
import { modelSourceNameInNamespace } from './storage-resolution';
import type { CollectionState } from './types';

const CHAIN_PARTS = {
  orderBy: { noun: 'an order', call: 'orderBy()' },
  limit: { noun: 'a limit', call: 'limit()' },
  offset: { noun: 'an offset', call: 'offset()' },
  cursor: { noun: 'a cursor', call: 'cursor()' },
  distinct: { noun: 'a distinct selection', call: 'distinct()' },
  distinctOn: { noun: 'a distinctOn selection', call: 'distinctOn()' },
} as const;

type ChainPartName = keyof typeof CHAIN_PARTS;

interface PresentParts {
  readonly nouns: readonly string[];
  readonly calls: readonly string[];
}

function presentParts(state: CollectionState, names: readonly ChainPartName[]): PresentParts {
  const present = names.filter((name) => {
    const value = state[name];
    return Array.isArray(value) ? value.length > 0 : value !== undefined;
  });
  return {
    nouns: present.map((name) => CHAIN_PARTS[name].noun),
    calls: present.map((name) => CHAIN_PARTS[name].call),
  };
}

function listed(items: readonly string[], conjunction: 'and' | 'or'): string {
  const last = items.at(-1) ?? '';
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} ${conjunction} ${last}` : last;
}

const HIDDEN_BY_A_FRAGMENT =
  'A fragment passed to with can add one without showing it at the call site.';

function isTriviallyTrue(condition: AnyExpression): boolean {
  return condition.kind === 'and' && condition.exprs.every(isTriviallyTrue);
}

/** The conditions the caller added: the collection's filters without the condition `variant()` added, which names a kind of row and is not a filter. */
export function callerFilters(state: CollectionState): readonly AnyExpression[] {
  return state.filters.filter((condition) => condition !== state.variantFilter);
}

/** Whether the collection holds a condition the caller wrote that is not trivially true. A variant's discriminator condition names a kind of row, not a filter, so it does not count. */
export function hasCallerCondition(state: CollectionState): boolean {
  return callerFilters(state).some((condition) => !isTriviallyTrue(condition));
}

/** Whether a write may run on the collection: it holds a condition the caller wrote, or `where(all())` said that every row is meant. */
export function hasWriteCondition(state: CollectionState): boolean {
  return state.whereAll || hasCallerCondition(state);
}

/** The collection methods that change the rows a filter matches. */
export type FilteredWriteMethod =
  | 'updateAll'
  | 'updateAndCount'
  | 'updateFirst'
  | 'deleteAll'
  | 'deleteAndCount'
  | 'deleteFirst';

/** Throws `ORM.WHERE_MISSING` when `method` would run on a collection whose filter has no condition, such as after `where({})` or a filter that came out empty. */
export function assertWriteHasCondition(
  state: CollectionState,
  modelName: string,
  method: FilteredWriteMethod,
): void {
  if (hasWriteCondition(state)) {
    return;
  }
  const firstRow = method === 'updateFirst' || method === 'deleteFirst';
  const variant =
    state.variantFilter === undefined
      ? ''
      : ' A variant names a kind of row, and does not count as a condition.';
  throw ormError(
    'ORM.WHERE_MISSING',
    `Cannot ${method} ${modelName}: its filter has no condition`,
    {
      why: `${method} changes ${firstRow ? 'the first row' : 'every row'} that matches the filter, and this filter has no conditions.${variant}`,
      fix: `Add a where with at least one condition. To ${firstRow ? 'choose from' : 'change'} every row on purpose, write where(all()) before ${method}().`,
      meta: { model: modelName, method },
    },
  );
}

/** Throws `ORM.ARGUMENT_INVALID` when the collection has a limit, an offset, a cursor or a distinct selection, which `method`, a write of every matching row, would ignore. */
export function assertBulkWriteIgnoresNothing(
  state: CollectionState,
  modelName: string,
  method: string,
): void {
  const { nouns, calls } = presentParts(state, [
    'limit',
    'offset',
    'cursor',
    'distinct',
    'distinctOn',
  ]);
  if (nouns.length === 0) {
    return;
  }
  const { limit, offset, cursor, distinct, distinctOn } = state;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot ${method} ${modelName}: the collection has ${listed(nouns, 'and')}`,
    {
      why: `${method} changes every row that matches the filter. The statement it runs cannot apply ${listed(nouns, 'or')}, so it would change more rows than the chain asks for. ${HIDDEN_BY_A_FRAGMENT}`,
      fix: `Remove ${listed(calls, 'and')} before ${method}, or read the rows first and change them by their ids.`,
      meta: {
        model: modelName,
        method,
        limit,
        offset,
        cursor,
        distinct: columnsOf(distinct),
        distinctOn: columnsOf(distinctOn),
      },
    },
  );
}

/** Throws `ORM.ARGUMENT_INVALID` when the collection has an order, a limit, an offset, a cursor or a distinct selection, which an update with a relation callback would ignore. */
export function assertRelationUpdateIgnoresNothing(
  state: CollectionState,
  modelName: string,
): void {
  const { nouns, calls } = presentParts(state, [
    'orderBy',
    'limit',
    'offset',
    'cursor',
    'distinct',
    'distinctOn',
  ]);
  if (nouns.length === 0) {
    return;
  }
  const { orderBy, limit, offset, cursor, distinct, distinctOn } = state;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot update ${modelName} with a relation mutation: the collection has ${listed(nouns, 'and')}`,
    {
      why: `An update that changes a relation finds its row by the filter alone. It would ignore ${listed(nouns, 'and')}, and could change another row than first() returns. ${HIDDEN_BY_A_FRAGMENT}`,
      fix: `Remove ${listed(calls, 'and')} before updateFirst, or filter to the one row, such as by its id.`,
      meta: {
        model: modelName,
        method: 'updateFirst',
        ordered: orderBy !== undefined && orderBy.length > 0,
        limit,
        offset,
        cursor,
        distinct: columnsOf(distinct),
        distinctOn: columnsOf(distinctOn),
      },
    },
  );
}

/** Throws `ORM.ARGUMENT_INVALID` when the collection has a limit, an offset, a cursor or a distinct selection, which `method`, a write of new rows, would ignore. An order is accepted: it changes nothing about the rows a create writes. */
export function assertCreateIgnoresNothing(
  state: CollectionState,
  modelName: string,
  method: string,
): void {
  const { nouns, calls } = presentParts(state, [
    'limit',
    'offset',
    'cursor',
    'distinct',
    'distinctOn',
  ]);
  if (nouns.length === 0) {
    return;
  }
  const { limit, offset, cursor, distinct, distinctOn } = state;
  const name = method.replace(/\(\)$/, '');
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot ${name} ${modelName}: the collection has ${listed(nouns, 'and')}`,
    {
      why: `${method} writes the rows it is given. ${listed(nouns, 'and')} says nothing about which row to write, so ${method} would ignore it. ${HIDDEN_BY_A_FRAGMENT}`,
      fix: `Remove ${listed(calls, 'and')} before ${method}. A filter is kept: the rows ${method} writes must be inside it.`,
      meta: {
        model: modelName,
        method,
        limit,
        offset,
        cursor,
        distinct: columnsOf(distinct),
        distinctOn: columnsOf(distinctOn),
      },
    },
  );
}

/** The methods that write new rows. */
export type CreateMethod = 'create' | 'createAll' | 'createAndCount' | 'upsert';

interface CreateTarget {
  readonly modelName: string;
  readonly namespaceId: string;
  readonly variantValue: string | undefined;
}

/** Throws `ORM.VARIANT_REQUIRED` when `method` would write new rows of a polymorphic model without `variant()`, which sets the discriminator and writes the variant's own row. */
export function assertCreatesThroughVariant(
  contract: Contract<SqlStorage>,
  { modelName, namespaceId, variantValue }: CreateTarget,
  method: CreateMethod,
): void {
  if (variantValue !== undefined) {
    return;
  }
  const polymorphism = resolvePolymorphismInfo(contract, namespaceId, modelName);
  if (polymorphism === undefined) {
    return;
  }
  const variants = [...polymorphism.variants.keys()];
  throw ormError(
    'ORM.VARIANT_REQUIRED',
    `${method}() on polymorphic model "${modelName}" needs a variant: call variant(value) first`,
    {
      why: `Every row of model "${modelName}" is a row of one of its variants, and only a write through variant(value) sets the discriminator "${polymorphism.discriminatorField}" and writes the variant's own fields. A default on the discriminator does not choose a variant.`,
      fix: `Call variant(value) before ${method}(). The values are ${listed(
        variants.map((value) => `"${value}"`),
        'and',
      )}.`,
      meta: { method, model: modelName, namespaceId, variants },
    },
  );
}

/** Throws `ORM.FIELD_REQUIRED` when a new row of `variant` has no value for a field the variant declares required. `columnsFromRelations` are the columns of the variant's table that a relation callback or the parent of a nested create fills. The database does not refuse such a row on every target, because the column of a variant that shares its base's table is nullable. */
export function assertRequiredVariantFields(
  contract: Contract<SqlStorage>,
  modelName: string,
  variant: PolymorphismVariantInfo,
  row: Readonly<Record<string, unknown>>,
  method: CreateMethod,
  columnsFromRelations: readonly string[],
): void {
  const missing = getOwnRequiredFields(contract, variant.namespaceId, variant.modelName).find(
    ({ name, column, hasDefault }) => {
      if (columnsFromRelations.includes(column)) return false;
      const value = Object.hasOwn(row, name) ? row[name] : undefined;
      return value === null || (value === undefined && !hasDefault);
    },
  );
  if (missing === undefined) {
    return;
  }
  throw ormError(
    'ORM.FIELD_REQUIRED',
    `${method}() on variant "${variant.modelName}" of model "${modelName}" has no value for the required field "${missing.name}"`,
    {
      why: `The contract declares "${missing.name}" required on "${variant.modelName}".`,
      fix: `Give "${missing.name}" a value that is not null or undefined.`,
      meta: { method, model: modelName, field: missing.name, variant: variant.value },
    },
  );
}

function columnsOf(refs: readonly ColumnRef[] | undefined): readonly string[] | undefined {
  return refs?.map(({ column }) => column);
}

/** Throws `ORM.OPERATION_UNSUPPORTED` when `method` would write to a model read from a view. On a view the method doesn't compile, but code generic over the model or the contract does. */
export function assertModelIsWritten(
  contract: Contract<SqlStorage>,
  { namespaceId, modelName }: Pick<CreateTarget, 'namespaceId' | 'modelName'>,
  method: string,
): void {
  const source = modelSourceNameInNamespace(contract, namespaceId, modelName);
  if (source?.entityKind !== 'view') return;
  const view = source.name;
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `${method}() cannot write to model "${modelName}": it is read from the view "${view}"`,
    {
      why: 'Prisma reads a view and never writes to it.',
      fix: 'Write to the models whose tables the view reads.',
      meta: { method, model: modelName, namespaceId, view, reason: 'view' },
    },
  );
}

/** Throws `ORM.OPERATION_UNSUPPORTED` when a relation callback would write through a relation to a model read from a view. */
export function assertRelationIsWritten(
  contract: Contract<SqlStorage>,
  model: string,
  relation: string,
  target: Pick<ResolvedRelation, 'toNamespace' | 'to' | 'cardinality' | 'on'>,
): void {
  const source = modelSourceNameInNamespace(contract, target.toNamespace, target.to);
  if (source?.entityKind !== 'view') return;
  const view = source.name;
  const fields = target.on.localFields.map((field) => `"${field}"`);
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `Relation "${relation}" on model "${model}" takes no nested write: model "${target.to}" is read from the view "${view}"`,
    {
      why: 'Prisma reads a view and never writes to it.',
      fix:
        target.cardinality === 'N:1'
          ? `Leave "${relation}" out of the data, and set ${listed(fields, 'and')} instead.`
          : `Leave "${relation}" out of the data, and write to the models whose tables the view reads.`,
      meta: { model, relation, relatedModel: target.to, view, reason: 'view' },
    },
  );
}
