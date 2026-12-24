import type { ApplicationDomain, ContractModelBase } from '@internal/contract/types';
import { defaultMongoDomainNamespaceId } from './default-namespace';
import { mongoModelsOf } from './mongo-models';

export type StoredModel = Pick<ContractModelBase, 'storage' | 'base' | 'owner'>;

/**
 * The root models of each collection, keyed by collection name: every model stored in the collection that is neither a variant nor embedded, sorted by name.
 */
export function collectionRootModelsOf(
  models: Record<string, StoredModel>,
): Record<string, readonly string[]> {
  const roots = new Map<string, string[]>();
  for (const [name, model] of Object.entries(models)) {
    const collection = model.storage['collection'];
    if (typeof collection !== 'string' || model.base !== undefined || model.owner !== undefined) {
      continue;
    }
    roots.set(collection, [...(roots.get(collection) ?? []), name]);
  }
  for (const names of roots.values()) names.sort();
  return Object.fromEntries(roots);
}

const rootModelsByCollection = new WeakMap<
  ApplicationDomain,
  Readonly<Record<string, readonly string[]>>
>();

/** The root models that share a collection with root model `modelName`. No discriminator tells their documents apart, so each of them is read from every document of the collection. ADR 324. */
export function rootModelsStoredWith(
  contract: { readonly domain: ApplicationDomain },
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
