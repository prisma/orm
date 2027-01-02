import { canonicalize } from '@internal/mongo-contract';
import type { MongoCollation } from '@internal/mongo-value';

/** The value MongoDB gives each collation option left out. The last four have another default in a few locales: https://www.mongodb.com/docs/manual/reference/collation-locales-defaults/ */
const USUAL_DEFAULTS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['strength', 3],
  ['caseLevel', false],
  ['numericOrdering', false],
  ['maxVariable', 'punct'],
  ['caseFirst', 'off'],
  ['alternate', 'non-ignorable'],
  ['normalization', false],
  ['backwards', false],
]);

function nonDefaultOptions(collation: MongoCollation): string {
  return canonicalize(
    Object.fromEntries(
      Object.entries<unknown>({ ...collation }).filter(
        ([option, value]) => value !== undefined && value !== USUAL_DEFAULTS.get(option),
      ),
    ),
  );
}

/** Whether two collations, as `effectiveCollation` gives them, are the same to MongoDB: an option written with its usual default is the same as one left out. This is wrong in the few locales with another default: in `fr_CA`, where `backwards` defaults to true, `backwards: false` still matches a collation that leaves it out. An index is then taken to serve a relation that it does not serve, which makes an include slow. The opposite mistake would stop a migration, because MongoDB refuses an index that it takes for the same as another. */
export function collationsMatch(
  first: MongoCollation | undefined,
  second: MongoCollation | undefined,
): boolean {
  if (first === undefined || second === undefined) return first === second;
  return nonDefaultOptions(first) === nonDefaultOptions(second);
}
