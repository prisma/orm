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

/** Whether two collations, as `effectiveCollation` gives them, are the same to MongoDB: an option written with its usual default is the same as one left out. In the few locales with another default for an option, such as `backwards` in `fr_CA`, that takes two collations that differ in it for the same. */
export function collationsMatch(
  first: MongoCollation | undefined,
  second: MongoCollation | undefined,
): boolean {
  if (first === undefined || second === undefined) return first === second;
  return nonDefaultOptions(first) === nonDefaultOptions(second);
}
