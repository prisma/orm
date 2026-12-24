import {
  collectionRootModelsOf,
  defaultMongoDomainNamespaceId,
  type MongoContract,
  mongoModelsOf,
} from '@internal/mongo-contract';

const rootModelsByCollection = new WeakMap<
  MongoContract['domain'],
  Readonly<Record<string, readonly string[]>>
>();

/** The root models that share a collection with root model `modelName`. No discriminator tells their documents apart, so each of them is read from every document of the collection. ADR 324. */
export function rootModelsStoredWith(
  contract: Pick<MongoContract, 'domain'>,
  modelName: string,
): readonly string[] {
  const { domain } = contract;
  let roots = rootModelsByCollection.get(domain);
  if (roots === undefined) {
    roots = collectionRootModelsOf({ ...mongoModelsOf(domain, defaultMongoDomainNamespaceId) });
    rootModelsByCollection.set(domain, roots);
  }
  const together = Object.values(roots).find((names) => names.includes(modelName)) ?? [];
  return together.filter((name) => name !== modelName);
}
