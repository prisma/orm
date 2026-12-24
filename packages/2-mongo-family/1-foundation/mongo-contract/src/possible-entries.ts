import type { MongoDocumentShape } from './collection-document-shapes';
import { holdsDocuments } from './validate-document-shapes';

type Entries = readonly MongoDocumentShape[];

/** The model each entry is of, when every entry can be given a model of its own; undefined when they can't. */
function modelOfEachEntry(
  entries: Entries,
  modelsHeldBy: (entry: MongoDocumentShape) => readonly string[],
): ReadonlyMap<string, MongoDocumentShape> | undefined {
  const entryOf = new Map<string, MongoDocumentShape>();
  const place = (entry: MongoDocumentShape, tried: Set<string>): boolean =>
    modelsHeldBy(entry).some((model) => {
      if (tried.has(model)) return false;
      tried.add(model);
      const displaced = entryOf.get(model);
      if (displaced !== undefined && !place(displaced, tried)) return false;
      entryOf.set(model, entry);
      return true;
    });
  return entries.every((entry) => place(entry, new Set())) ? entryOf : undefined;
}

/**
 * The entries of one collection that can be the documents of each of its root models, given what the models declare. An entry holds the documents of at least one model, and may hold more than the model declares. So an entry can be a model's when it holds what the model declares and the other models still account for every other entry. Two or more remain when the contract does not tell the models apart.
 */
export function possibleEntriesOf(
  declared: ReadonlyMap<string, MongoDocumentShape>,
  entries: Entries,
): ReadonlyMap<string, Entries> {
  const held = new Map(
    [...declared].map(([model, shape]) => [
      model,
      entries.filter((entry) => holdsDocuments(entry, shape)),
    ]),
  );
  const models = new Map(
    entries.map((entry) => [
      entry,
      [...held].flatMap(([model, own]) => (own.includes(entry) ? [model] : [])),
    ]),
  );
  const modelsHeldBy = (entry: MongoDocumentShape) => models.get(entry) ?? [];
  const entryOf = modelOfEachEntry(entries, modelsHeldBy);
  if (entryOf === undefined) return held;

  /** The entries `model` can take instead of `own`: those whose model can, directly or through others, take over `own`. */
  const alternatives = (model: string, own: MongoDocumentShape, all: Entries): Entries => {
    const reached = new Set([own]);
    for (const entry of reached) {
      for (const other of modelsHeldBy(entry)) {
        if (other === model) continue;
        const next = entryOf.get(other);
        if (next === undefined) return all;
        reached.add(next);
      }
    }
    return all.filter((entry) => reached.has(entry));
  };
  return new Map(
    [...held].map(([model, all]) => {
      const own = entryOf.get(model);
      return [model, own === undefined ? all : alternatives(model, own, all)];
    }),
  );
}
