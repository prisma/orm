import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { collectionRootModelsOf, type MongoContract } from '@internal/mongo-contract';
import type { NextAction, StructuredErrorOptions } from '@internal/utils/structured-error';
import { ormError } from './orm-errors';

type FromCall = 'from()' | 'from() inside lookup()';

const collectionRootModelsByContract = new WeakMap<object, Record<string, readonly string[]>>();

/** Worked out once for each contract, because applications build plans per request. */
function cachedCollectionRootModelsOf(contract: MongoContract): Record<string, readonly string[]> {
  const known = collectionRootModelsByContract.get(contract);
  if (known !== undefined) return known;
  const rootModels = collectionRootModelsOf(domainModelsAtDefaultNamespace(contract.domain));
  collectionRootModelsByContract.set(contract, rootModels);
  return rootModels;
}

function rootModelNamesOf(contract: MongoContract, collection: string): readonly string[] {
  const rootModels = cachedCollectionRootModelsOf(contract);
  return Object.hasOwn(rootModels, collection) ? (rootModels[collection] ?? []) : [];
}

/** The name of the one root model stored in `collection`. Throws if there is none, or if there are several. */
export function onlyRootModelNameOf(
  contract: MongoContract,
  collection: string,
  call: FromCall,
): string {
  const [name, ...others] = rootModelNamesOf(contract, collection);
  if (name !== undefined && others.length === 0) return name;
  const refusal = refusalOf(contract, collection, call);
  if (refusal === undefined) throw unknownCollectionError(contract, collection, call);
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `${call}: can't be used on the collection "${collection}": ${refusal.reason}`,
    { ...adviceOf(refusal.nextActions), meta: { collection, models: refusal.models } },
  );
}

function adviceOf(
  nextActions: readonly NextAction[],
): Pick<StructuredErrorOptions, 'fix' | 'nextActions'> {
  const sentences = nextActions.flatMap(({ label, reason }) =>
    reason === undefined ? [label] : [label, reason],
  );
  return { fix: `${sentences.join('. ')}.`, nextActions };
}

function dbOrmExpression(root: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(root) ? `db.orm.${root}` : `db.orm[${JSON.stringify(root)}]`;
}

function waysAround(
  contract: MongoContract,
  collection: string,
  call: FromCall,
): readonly NextAction[] {
  if (call === 'from() inside lookup()') {
    return [
      {
        kind: 'edit-file',
        label: `Join it with .pipe(new MongoLookupStage({ from: "${collection}", localField, foreignField, as })), from @prisma/orm-mongo/query-ast/execution`,
      },
    ];
  }
  const rootModels = rootModelNamesOf(contract, collection);
  return [
    {
      kind: 'user-choice',
      label: `In an application, build the command with db.raw.collection("${collection}")`,
      reason: 'The values in its rows are those of the driver, such as an ObjectId',
    },
    {
      kind: 'user-choice',
      label:
        'In a migration, use rawAggregate, rawUpdateMany or deleteDocuments, or pass a raw command to rawCommand',
    },
    ...Object.entries(contract.roots)
      .filter(([, { model }]) => rootModels.includes(model))
      .map(
        ([root, { model }]): NextAction => ({
          kind: 'user-choice',
          label: `In an application, use ${dbOrmExpression(root)} for the model ${model}`,
          reason:
            'Its queries also find, update and delete the documents of the other models, and its rows leave out the fields that this model lacks',
        }),
      ),
  ];
}

/** Why `from()` refuses a collection without exactly one root model, and what to use instead. */
function refusalOf(contract: MongoContract, collection: string, call: FromCall) {
  const instead =
    call === 'from()'
      ? `In an application, use db.raw.collection("${collection}").`
      : `Join it with .pipe(new MongoLookupStage({ from: "${collection}", ... })).`;
  const nextActions = waysAround(contract, collection, call);
  const rootModels = rootModelNamesOf(contract, collection);
  if (rootModels.length > 1) {
    return {
      models: rootModels,
      nextActions,
      reason: `it stores several models (${rootModels.join(', ')}), and nothing in a document says to which of them it belongs. ${instead}`,
    };
  }
  const stored = Object.entries(domainModelsAtDefaultNamespace(contract.domain)).filter(
    ([, model]) => model.storage['collection'] === collection,
  );
  if (stored.length === 0) return undefined;
  const declared = stored.map(([name, { base, owner }]) =>
    base === undefined
      ? `${name}, which it also declares as embedded in ${owner}`
      : `${name}, which it also declares as a variant of ${base.model}`,
  );
  return {
    models: stored.map(([name]) => name),
    nextActions,
    reason: `the contract gives it only to ${declared.join(', and to ')}, but from() needs a model that is neither embedded nor a variant. ${instead}`,
  };
}

function unknownCollectionError(contract: MongoContract, collection: string, call: FromCall) {
  const models = domainModelsAtDefaultNamespace(contract.domain);
  const home = Object.hasOwn(models, collection)
    ? models[collection]?.storage['collection']
    : undefined;
  const refusal =
    typeof home === 'string' && rootModelNamesOf(contract, home).length !== 1
      ? refusalOf(contract, home, call)
      : undefined;
  const collections = [
    ...new Set(
      Object.values(models).flatMap(({ storage }) =>
        typeof storage['collection'] === 'string' ? [storage['collection']] : [],
      ),
    ),
  ].join(', ');
  const unknown = `${call}: the contract has no collection "${collection}".`;
  if (typeof home !== 'string') {
    return ormError('ORM.COLLECTION_UNKNOWN', `${unknown} Collections: ${collections}`, {
      ...adviceOf([{ kind: 'user-choice', label: `Pass one of the collections: ${collections}` }]),
      meta: { collection },
    });
  }
  const stored = `The model ${collection} is stored in the collection "${home}"`;
  if (refusal !== undefined) {
    return ormError(
      'ORM.COLLECTION_UNKNOWN',
      `${unknown} ${stored}, where from() can't be used: ${refusal.reason}`,
      { ...adviceOf(refusal.nextActions), meta: { collection } },
    );
  }
  return ormError('ORM.COLLECTION_UNKNOWN', `${unknown} ${stored}.`, {
    ...adviceOf([
      { kind: 'edit-file', label: `Pass "${home}", the collection of the model ${collection}` },
    ]),
    meta: { collection },
  });
}
