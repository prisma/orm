import { blindCast } from '@internal/utils/casts';
import { addressedModel, callerFieldUnknown, getModelFieldColumns } from './collection-contract';
import { isModelCollection } from './fragments';
import { ormError } from './orm-errors';
import type { OptionalFiltersResult } from './types';
import { describeGiven, isFilterObject } from './undefined-values';

function hasWhere(value: object): value is { where(filters: object): unknown } {
  return 'where' in value && typeof value.where === 'function';
}

/** What `optionalFilters` returns: a function for `with` that filters the collection on each value that is set, or returns `undefined` when none is. */
export type OptionalFilters<Given extends object> = <C>(
  collection: C,
) => OptionalFiltersResult<C, Given>;

/**
 * Equality filters to apply only when their value is set, for `with`: `.with(optionalFilters({ status, published }))` adds `where({ status })` when `status` is not `undefined`, and the same for each other value. `null`, `0`, `false` and `''` are values to filter by. When every value is `undefined`, the collection is unchanged, so a bulk write still needs another filter. Keep a required filter in `where`, which refuses it when it is missing, and name the fields you allow: never pass a request object, whose keys the caller chooses.
 */
export function optionalFilters<const Given extends object>(values: Given): OptionalFilters<Given> {
  if (!isFilterObject(values) || Array.isArray(values)) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot build optionalFilters: it was given ${describeGiven(values)}, not an object of filter values`,
      {
        why: 'optionalFilters filters on each field of one object, so anything else names no fields to filter on.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Pass one object whose fields are the optional values, as in optionalFilters({ status, published }).',
          },
        ],
        meta: { method: 'optionalFilters', problem: 'not-a-filter' },
      },
    );
  }
  const entries = Object.entries(values);
  const set = Object.fromEntries(entries.filter(([, value]) => value !== undefined));
  return blindCast<
    OptionalFilters<Given>,
    'the type checks each field against the model of the collection with passes when it can; the function checks every field at run time'
  >((collection: unknown) => {
    if (!isModelCollection(collection) || !hasWhere(collection)) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        'optionalFilters returns a function for with(), not a condition',
        {
          why: 'The function adds where() to the collection with() passes it. where(), first() and a relation filter pass it something else.',
          nextActions: [
            {
              kind: 'user-choice',
              label: 'Write .with(optionalFilters({ … })) on the collection.',
            },
          ],
          meta: { method: 'optionalFilters', problem: 'not-a-collection' },
        },
      );
    }
    const contract = collection.ctx.context.contract;
    const [namespaceId, modelName] = addressedModel(
      contract,
      collection.namespaceId,
      collection.modelName,
      collection.state?.variantValue,
    );
    const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);
    for (const [fieldName] of entries) {
      if (Object.hasOwn(fieldColumns, fieldName)) continue;
      const unknown = callerFieldUnknown(contract, namespaceId, fieldColumns, modelName, fieldName);
      throw ormError('ORM.FIELD_UNKNOWN', unknown.message, {
        why: `optionalFilters adds a filter for each key of the object it is given, so every key must be a field of ${modelName}. An object taken whole from a request has the keys its caller chose.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Name the fields to filter on, one by one, as in const { status } = input; optionalFilters({ status }).',
          },
        ],
        meta: { ...unknown.meta, method: 'optionalFilters' },
      });
    }
    return Object.keys(set).length === 0 ? undefined : collection.where(set);
  });
}
