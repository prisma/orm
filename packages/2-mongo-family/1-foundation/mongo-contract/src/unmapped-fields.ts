import type {
  DocumentModel,
  MongoDocumentFields,
  MongoDocumentShape,
} from './collection-document-shapes';
import { collectionRootModelsOf } from './collection-root-models';
import type { MongoContract } from './contract-types';
import type { MongoModelReference } from './model-collections';
import { mongoModelsOf } from './mongo-models';
import { possibleEntriesOf } from './possible-entries';
import { DOCUMENT_ID } from './stored-names';
import { documentsDeclaredBy } from './validate-document-shapes';

type Models = Readonly<Record<string, DocumentModel>>;
type UnmappedByModel = ReadonlyMap<string, ReadonlySet<string>>;

const NONE: ReadonlySet<string> = new Set();

function namesBeyond(stored: MongoDocumentFields, declared: MongoDocumentFields): string[] {
  return Object.keys(stored).filter(
    (name) => name !== DOCUMENT_ID && !Object.hasOwn(declared, name),
  );
}

/** The stored names `entry` holds beyond those the root model and its variants declare, by the model whose documents hold them. */
function beyondModels(
  rootModel: string,
  models: Models,
  declared: MongoDocumentShape,
  entry: MongoDocumentShape,
): readonly (readonly [string, readonly string[]])[] {
  const variants = Object.entries(models[rootModel]?.variants ?? {}).map(([value, { model }]) => {
    const stored = entry.variants?.[value]?.fields ?? {};
    return [
      model,
      namesBeyond(stored, { ...declared.fields, ...declared.variants?.[value]?.fields }),
    ] as const;
  });
  return [[rootModel, namesBeyond(entry.fields, declared.fields)], ...variants];
}

function unmappedIn(contract: MongoContract, namespaceId: string): UnmappedByModel {
  const models = mongoModelsOf(contract.domain, namespaceId);
  const collections = contract.storage.namespaces[namespaceId]?.entries.collection ?? {};
  const unmapped = new Map<string, Set<string>>();
  for (const [collection, rootModels] of Object.entries(collectionRootModelsOf(models))) {
    const entries = Object.hasOwn(collections, collection)
      ? collections[collection]?.documentShapes
      : undefined;
    if (entries === undefined) continue;
    const declared = new Map(
      rootModels.flatMap((name) => {
        const shape = documentsDeclaredBy(models, name);
        return shape === undefined ? [] : [[name, shape] as const];
      }),
    );
    const possible = possibleEntriesOf(declared, entries);
    for (const [name, shape] of declared) {
      for (const entry of possible.get(name) ?? []) {
        for (const [model, names] of beyondModels(name, models, shape, entry)) {
          unmapped.set(model, new Set([...(unmapped.get(model) ?? []), ...names]));
        }
      }
    }
  }
  return unmapped;
}

const unmappedOfContract = new WeakMap<MongoContract, Map<string, UnmappedByModel>>();

/**
 * The stored names that the documents of a root model or a variant hold and no field of the model maps, such as a field that a Prisma 6 schema marks `@ignore` (ADR 267), read from the `documentShapes` of its collection. A variant's leave out its base's. When the contract does not tell which of two root models of a collection holds a field, it counts for both, so that no plan removes it. Empty for a contract that records no `documentShapes`.
 */
export function unmappedStoredNamesOf(
  contract: MongoContract,
  { namespaceId, model }: MongoModelReference,
): ReadonlySet<string> {
  const known = unmappedOfContract.get(contract) ?? new Map<string, UnmappedByModel>();
  unmappedOfContract.set(contract, known);
  const inNamespace = known.get(namespaceId) ?? unmappedIn(contract, namespaceId);
  known.set(namespaceId, inNamespace);
  return inNamespace.get(model) ?? NONE;
}
