import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { collectionRootModelsOf, type MongoContract } from '@internal/mongo-contract';
import { ormError } from './orm-errors';

type FromCall = 'from()' | 'from() inside lookup()';

const alternativeTo: Readonly<Record<FromCall, string>> = {
  'from()':
    'In a migration, use rawAggregate(...), rawUpdateMany(...) or deleteDocuments(...), or rawCommand(...) with a raw command, such as RawInsertManyCommand. In an application, write the command with db.raw.',
  'from() inside lookup()': 'Write the $lookup stage yourself and add it with .pipe(stage).',
};

const ormWarning: Readonly<Record<FromCall, string>> = {
  'from()':
    "There, you can also use the ORM (db.orm), but it doesn't tell the models apart either: a query also finds, updates and deletes the documents of the other models.",
  'from() inside lookup()':
    "In an application, you can also use the ORM (db.orm), but it doesn't tell the models apart either: a query also finds the documents of the other models.",
};

const collectionRootModelsByContract = new WeakMap<object, Record<string, readonly string[]>>();

/** Worked out once for each contract, because applications build plans per request. */
function cachedCollectionRootModelsOf(contract: MongoContract): Record<string, readonly string[]> {
  const known = collectionRootModelsByContract.get(contract);
  if (known !== undefined) return known;
  const rootModels = collectionRootModelsOf(domainModelsAtDefaultNamespace(contract.domain));
  collectionRootModelsByContract.set(contract, rootModels);
  return rootModels;
}

/** The name of the one root model stored in `collection`. Throws if there is none, or if there are several. */
export function rootModelNameIn(
  contract: MongoContract,
  collection: string,
  call: FromCall,
): string {
  const rootModels = cachedCollectionRootModelsOf(contract);
  const [name, ...others] = Object.hasOwn(rootModels, collection)
    ? (rootModels[collection] ?? [])
    : [];
  if (name === undefined) throw noRootModelError(contract, collection, call, rootModels);
  if (others.length > 0) {
    const names = [name, ...others];
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `${call}: the collection "${collection}" stores several models: ${names.join(', ')}. Nothing in a document says to which of them it belongs, so from() can't tell which fields it has. ${alternativeTo[call]} ${ormWarning[call]}`,
      { meta: { collection, models: names } },
    );
  }
  return name;
}

function noRootModelError(
  contract: MongoContract,
  collection: string,
  call: FromCall,
  rootModels: Record<string, readonly string[]>,
) {
  const models = Object.entries(domainModelsAtDefaultNamespace(contract.domain));
  const taken = Object.keys(rootModels).filter((name) => rootModels[name]?.length === 1);
  const usable = taken.length === 0 ? '' : ` Collections that from() takes: ${taken.join(', ')}`;
  const stored = models.filter(([, model]) => model.storage['collection'] === collection);
  if (stored.length > 0) {
    const reasons = stored.map(([name, { base, owner }]) =>
      base === undefined
        ? `${name}, which is embedded in ${owner}`
        : `${name}, which is a variant of ${base.model}`,
    );
    return ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `${call}: can't be used on the collection "${collection}", because it stores only ${reasons.join('; ')}. ${alternativeTo[call]}${usable}`,
      { meta: { collection, models: stored.map(([name]) => name) } },
    );
  }
  const home = models.find(([name]) => name === collection)?.[1].storage['collection'];
  const refused = typeof home === 'string' && !taken.includes(home) ? ', which from() refuses' : '';
  const hint =
    home === undefined
      ? ''
      : ` The model "${collection}" is stored in the collection "${home}"${refused}.`;
  return ormError(
    'ORM.COLLECTION_UNKNOWN',
    `${call}: the contract has no collection "${collection}". Pass a collection's name in the database, not a model's.${hint}${usable}`,
    { meta: { collection } },
  );
}
