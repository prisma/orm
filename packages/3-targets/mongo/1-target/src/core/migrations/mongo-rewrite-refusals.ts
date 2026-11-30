import type { ContractWithDomain } from '@internal/contract/types';
import type {
  MigrationPlannerConflict,
  ModelCoordinate,
  ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import {
  otherModelsReached,
  type SelectedVariant,
  validatorRootShapesOf,
} from '@internal/mongo-contract';
import type { MongoFieldRewriteMeta } from '@internal/mongo-query-ast/control';
import { joinedList, modelNamesText, quotedList } from './mongo-plan-text';
import { renameRefused } from './mongo-storage-renames';

export const SEPARATE_THE_MODELS =
  'move the models to separate collections, or carry out the change yourself, with a filter that selects only their documents, in a dataTransform operation of the migration.ts that migration plan writes or in mongosh';

export function sharedCollectionWhy(
  collection: string,
  others: readonly string[],
  change: string,
): string {
  return `Collection ${JSON.stringify(collection)} stores several models and no discriminator tells their documents apart, so ${change} of ${quotedList(others)} too.`;
}

/** How a model that blocks a rewrite came to share its documents in the destination. */
export type Arrival = 'joinsCollection' | 'startsStoringField';

/** The arrival of destination model `model` in `collection` with a field stored as `storedName`; `undefined` when the origin already stores it there with that field. */
export type ArrivalOf = (
  model: ModelCoordinate,
  collection: string,
  storedName: string,
) => Arrival | undefined;

/**
 * The order that works when every model blocking a rewrite arrives in the destination: the change
 * in an earlier migration, before they do, when their documents do not hold the field yet. Empty
 * when one of them does not arrive, and for a rewrite that reaches a model's documents whether or
 * not they hold the field, since an earlier migration reaches a model already there just the same.
 */
export function earlierMigrationText(
  arrivals: readonly { readonly name: string; readonly arrival: Arrival | undefined }[],
  collection: string,
  field: string,
  reaches: 'holding' | 'selected',
): string {
  if (
    arrivals.length === 0 ||
    arrivals.some(
      ({ arrival }) =>
        arrival === undefined || (reaches === 'selected' && arrival === 'startsStoringField'),
    )
  ) {
    return '';
  }
  const before = arrivals.map(({ name, arrival }) =>
    arrival === 'joinsCollection'
      ? `model ${JSON.stringify(name)} is added to collection ${JSON.stringify(collection)}`
      : `model ${JSON.stringify(name)} stores field ${JSON.stringify(field)}`,
  );
  return ` Or make the change in an earlier migration, before ${joinedList(before)}.`;
}

export const TIME_SERIES_UPDATES =
  'MongoDB updates the documents of a time-series collection only through its metaField';

/** The advice for a statement refused in a time-series collection, the change it would rewrite the documents for needing no rewrite there, ending with what the documents written before keep. */
export function timeSeriesLeaveOut(documentsKeep: string): string {
  return `Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and ${documentsKeep}.`;
}

export const KEEP_THEIR_VALUES = 'the documents written before keep their values';

/** What the documents written before keep when a fill is left out: true whether the field or key is new or was optional. */
const ARE_NOT_CHANGED = 'the documents written before are not changed';

/** What a planned rewrite does to a field's documents: a kind an operation's `meta.rewrite` names, or one carried out by an operation that names none. */
export type RewriteKind = MongoFieldRewriteMeta['kind'] | 'removal' | 'conversion' | 'backfill';

/** A rewrite the plan writes into one collection's documents, as its refusals read it. */
export interface PlannedRewrite {
  readonly kind: RewriteKind;
  readonly collection: string;
  /** The stored name of the field the rewrite changes. */
  readonly field: string;
  /** The variant whose documents it selects; `undefined` for a root model's documents. */
  readonly variant: SelectedVariant | undefined;
  /** The model whose documents it changes; `undefined` when no origin contract names it. */
  readonly model: ModelCoordinate | undefined;
  /** For a rewrite of a key inside the field: the field the key stores, in words, and the other models whose documents the same rewrite is planned for. */
  readonly storedKey: { readonly key: string; readonly together: readonly string[] } | undefined;
  /** For a contract change no statement asks for, how to leave it out of the contract instead; `undefined` for a rewrite a statement asks for (`--rename`, `--convert`, `--backfill`). */
  readonly keepAdvice: string | undefined;
  /** For a key rename or a value replacement, the rename statement that asks for it, which its refusal carries; `undefined` for a contract change, and for every other kind of rewrite, whose refusal kind does not depend on it. */
  readonly renameStatement: ResolvedMigrationStatement | undefined;
}

interface RewriteWords {
  /** The kind of a refusal; `undefined` for a rename or a value replacement, refused as a statement or a contract change the plan cannot make. */
  readonly conflictKind: string | undefined;
  readonly verb: string;
  /** The verb for a key a rewrite names, as in "rename value object field "Address.street" inside". */
  readonly keyVerb: string | undefined;
  readonly preposition: string;
  /** Whether the rewrite reaches only the documents that hold the field, or every document its filter selects. */
  readonly reaches: 'holding' | 'selected';
  /**
   * Why a time-series collection refuses the rewrite, as the refusal's advice, given whether a statement asks for the rewrite; `undefined` for a kind the planner plans only to fit documents to a validator, so only in a collection the contract gives one (see `rewritesToFitValidator`). If the origin holds that collection as time-series, the contract changes the collection's time-series option, which MongoDB cannot change and the collection plan refuses.
   */
  readonly timeSeries: ((fromStatement: boolean) => string) | undefined;
  readonly sharedChange: string;
  readonly sharedGoal: (model: string, others: string) => string;
}

const WORDS: Readonly<Record<RewriteKind, RewriteWords>> = {
  removal: {
    keyVerb: undefined,
    conflictKind: 'fieldRemovalRefused',
    verb: 'remove',
    preposition: 'from',
    reaches: 'holding',
    timeSeries: undefined,
    sharedChange: 'removing the field would remove it from the documents',
    sharedGoal: (_model, others) => `To keep it in ${others} documents only`,
  },
  cast: {
    keyVerb: undefined,
    conflictKind: 'typeChangeRefused',
    verb: 'cast',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: undefined,
    sharedChange: 'casting the field would cast it in the documents',
    sharedGoal: (model) => `To change it in ${model} documents only`,
  },
  conversion: {
    keyVerb: undefined,
    conflictKind: 'typeChangeRefused',
    verb: 'convert',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: () =>
      `so a data transform cannot convert the values of the field. ${timeSeriesLeaveOut(KEEP_THEIR_VALUES)}`,
    sharedChange: 'the data transform would convert it in the documents',
    sharedGoal: (model) => `To change it in ${model} documents only`,
  },
  fill: {
    keyVerb: undefined,
    conflictKind: 'fieldFillRefused',
    verb: 'fill',
    preposition: 'in',
    reaches: 'selected',
    timeSeries: undefined,
    sharedChange: 'filling the field would add it to the documents',
    sharedGoal: (model) => `To fill it in ${model} documents only`,
  },
  backfill: {
    keyVerb: undefined,
    conflictKind: 'fieldFillRefused',
    verb: 'backfill',
    preposition: 'in',
    reaches: 'selected',
    timeSeries: () =>
      `so a data transform cannot fill the field. ${timeSeriesLeaveOut(ARE_NOT_CHANGED)}`,
    sharedChange: 'the data transform would fill it in the documents',
    sharedGoal: (model) => `To fill it in ${model} documents only`,
  },
  renameStoredKey: {
    keyVerb: 'rename',
    conflictKind: undefined,
    verb: 'rename a key inside',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: (fromStatement) =>
      `so the key cannot be renamed in the documents. Keep the key's name in the contract, then run this command again${fromStatement ? ' without this statement' : ''}.`,
    sharedChange: 'renaming the key would rename it in the documents',
    sharedGoal: (model) => `To rename it in ${model} documents only`,
  },
  removeStoredKey: {
    keyVerb: 'remove',
    conflictKind: 'fieldRemovalRefused',
    verb: 'remove a key inside',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: undefined,
    sharedChange: 'removing the key would remove it from the documents',
    sharedGoal: (_model, others) => `To keep it in ${others} documents only`,
  },
  replaceStoredValue: {
    keyVerb: 'replace',
    conflictKind: undefined,
    verb: 'replace a value inside',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: (fromStatement) =>
      `so the stored value cannot be replaced in the documents. Keep the enum value's stored value in the contract, then run this command again${fromStatement ? ' without this statement' : ''}.`,
    sharedChange: 'replacing the value would replace it in the documents',
    sharedGoal: (model) => `To replace it in ${model} documents only`,
  },
  removeStoredValue: {
    keyVerb: 'remove',
    conflictKind: 'fieldRemovalRefused',
    verb: 'remove a value inside',
    preposition: 'from',
    reaches: 'holding',
    timeSeries: undefined,
    sharedChange: 'removing the value would remove it from the documents',
    sharedGoal: (_model, others) => `To keep it in ${others} documents only`,
  },
  fillStoredKey: {
    keyVerb: 'fill',
    conflictKind: 'fieldFillRefused',
    verb: 'fill a key inside',
    preposition: 'in',
    reaches: 'holding',
    timeSeries: () =>
      `so a data transform cannot fill the key. ${timeSeriesLeaveOut(ARE_NOT_CHANGED)}`,
    sharedChange: 'filling the key would fill it in the documents',
    sharedGoal: (model) => `To fill it in ${model} documents only`,
  },
};

/** What a rewrite's refusals read about its collection: whether it is a time-series collection, and its validator before the change. */
export interface RewriteCollection {
  readonly timeSeries: boolean;
  /** The `$jsonSchema` of the collection's validator before the change; `undefined` when it has none. */
  readonly validator: unknown;
}

/** What a rewrite does, as a refusal names it: the key it rewrites inside the field, when it names one. */
function action(rewrite: PlannedRewrite): string {
  const words = WORDS[rewrite.kind];
  return rewrite.storedKey !== undefined && words.keyVerb !== undefined
    ? `${words.keyVerb} ${rewrite.storedKey.key} inside`
    : words.verb;
}

/** The refusal of `rewrite`, of its kind's conflict kind, or built as a rename refusal when its kind has none. */
function refusalOf(
  rewrite: PlannedRewrite,
  summary: string,
  why: string,
): MigrationPlannerConflict {
  const { conflictKind } = WORDS[rewrite.kind];
  return conflictKind === undefined
    ? renameRefused(rewrite.renameStatement, summary, why)
    : { kind: conflictKind, summary, why };
}

/** The refusal of a rewrite in a time-series collection, whose documents MongoDB does not let an update change outside the metaField. */
export function timeSeriesRefusal(rewrite: PlannedRewrite): MigrationPlannerConflict | undefined {
  const words = WORDS[rewrite.kind];
  if (words.timeSeries === undefined) return undefined;
  return refusalOf(
    rewrite,
    `Cannot ${action(rewrite)} field ${JSON.stringify(rewrite.field)} ${words.preposition} collection ${JSON.stringify(rewrite.collection)}: it is a time-series collection`,
    `${TIME_SERIES_UPDATES}, ${words.timeSeries(rewrite.keepAdvice === undefined)}`,
  );
}

/**
 * The refusal of a rewrite whose documents another model stored in the same collection shares:
 * another root model when no discriminator value selects the rewrite's documents, or another root
 * model's variant with the same discriminator field and value. A removal, cast or conversion reaches
 * the models that hold the field; a fill or backfill reaches every model its filter selects. Without
 * an origin contract, a cast in a collection whose validator describes several root models is
 * refused, since nothing tells their documents apart.
 */
function sharedCollectionRefusal(
  rewrite: PlannedRewrite,
  contract: ContractWithDomain,
  validator: unknown,
  arrivalOf: ArrivalOf | undefined,
): MigrationPlannerConflict | undefined {
  const words = WORDS[rewrite.kind];
  const { collection, field, model } = rewrite;
  if (model === undefined) {
    if (
      rewrite.kind === 'removal' ||
      rewrite.kind === 'removeStoredKey' ||
      validatorRootShapesOf(validator).length <= 1
    ) {
      return undefined;
    }
    return refusalOf(
      rewrite,
      `Cannot ${action(rewrite)} field ${JSON.stringify(field)} ${words.preposition} collection ${JSON.stringify(collection)}: the collection stores several root models`,
      'No discriminator tells their documents apart, and without the origin contract the plan cannot tell which documents belong to the model that changed. Plan the change with migration plan --from <hash of the migration the database is at>.',
    );
  }
  const others = otherModelsReached(
    contract.domain,
    model,
    collection,
    rewrite.variant,
    words.reaches === 'holding' ? field : undefined,
  ).filter((name) => !(rewrite.storedKey?.together.includes(name) ?? false));
  if (others.length === 0) return undefined;
  const named = quotedList(others);
  const modelName = JSON.stringify(model.model);
  const earlier =
    arrivalOf === undefined
      ? ''
      : earlierMigrationText(
          others.map((name) => ({
            name,
            arrival: arrivalOf({ namespaceId: model.namespaceId, model: name }, collection, field),
          })),
          collection,
          field,
          words.reaches,
        );
  return refusalOf(
    rewrite,
    `Cannot ${action(rewrite)} field ${JSON.stringify(field)} of model ${modelName} ${words.preposition} collection ${JSON.stringify(collection)}: ${modelNamesText(others)} ${words.reaches === 'holding' ? (others.length === 1 ? 'stores it' : 'store it') : others.length === 1 ? 'is stored' : 'are stored'} in the same collection`,
    `${sharedCollectionWhy(collection, others, words.sharedChange)} ${words.sharedGoal(modelName, named)}, ${rewrite.keepAdvice === undefined ? SEPARATE_THE_MODELS : `move the models to separate collections, or ${rewrite.keepAdvice}`}.${earlier}`,
  );
}

/**
 * Why the plan refuses a rewrite of its collection's documents: MongoDB does not let an update change
 * a time-series collection's documents except through the metaField, and a rewrite must not change
 * the documents of another model stored in the same collection. The planner refuses every rewrite it
 * plans with these, and with `arrivalOf` names the earlier migration that works; the runner asks them
 * before it names a statement that would plan one.
 */
export function rewriteRefusals(
  rewrite: PlannedRewrite,
  contract: ContractWithDomain,
  collection: RewriteCollection,
  arrivalOf: ArrivalOf | undefined,
): readonly MigrationPlannerConflict[] {
  const shared = sharedCollectionRefusal(rewrite, contract, collection.validator, arrivalOf);
  const timeSeries = collection.timeSeries ? timeSeriesRefusal(rewrite) : undefined;
  return [
    ...(timeSeries === undefined ? [] : [timeSeries]),
    ...(shared === undefined ? [] : [shared]),
  ];
}
