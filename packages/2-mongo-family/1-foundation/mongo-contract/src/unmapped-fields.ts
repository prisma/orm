import type {
  DocumentModel,
  MongoDocumentFields,
  MongoDocumentShape,
} from './collection-document-shapes';
import { collectionRootModelsOf } from './collection-root-models';
import type { MongoContract } from './contract-types';
import type { MongoModelReference } from './model-collections';
import { mongoModelsOf } from './mongo-models';
import { DOCUMENT_ID } from './stored-names';
import { documentsDeclaredBy, holdsDocuments } from './validate-document-shapes';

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

/**
 * The entries that can be the documents of one root model. An entry with exactly its fields is the one. Without such an entry, it is one that holds them and more: not one that is exactly another model's, when there is a choice. Several can remain; then a field any of them holds counts, so that no plan removes it.
 */
function entriesOf(
  declared: MongoDocumentShape,
  others: readonly MongoDocumentShape[],
  entries: readonly MongoDocumentShape[],
): readonly MongoDocumentShape[] {
  const isExact = (entry: MongoDocumentShape, shape: MongoDocumentShape) =>
    holdsDocuments(entry, shape) && holdsDocuments(shape, withDeclaredId(entry, shape));
  if (entries.some((entry) => isExact(entry, declared))) return [];
  const holding = entries.filter((entry) => holdsDocuments(entry, declared));
  const free = holding.filter((entry) => !others.some((other) => isExact(entry, other)));
  return free.length > 0 ? free : holding;
}

/** `entry` without the `_id` MongoDB adds, when the model that declares `shape` declares none. */
function withDeclaredId(entry: MongoDocumentShape, shape: MongoDocumentShape): MongoDocumentShape {
  if (Object.hasOwn(shape.fields, DOCUMENT_ID)) return entry;
  const { [DOCUMENT_ID]: _, ...fields } = entry.fields;
  return { ...entry, fields };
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
    for (const [name, shape] of declared) {
      const others = [...declared].flatMap(([other, each]) => (other === name ? [] : [each]));
      for (const entry of entriesOf(shape, others, entries)) {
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
 * The stored names that the documents of a root model or a variant hold and no field of the model maps, such as a field that a Prisma 6 schema marks `@ignore` (ADR 267), read from the `documentShapes` of its collection. A variant's leave out its base's. Empty for a contract that records no `documentShapes`.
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
