import { canonicalize } from './canonicalize';

/** The collation flags whose default is `false` for every locale. */
export const FALSE_BY_DEFAULT_COLLATION_FLAGS: ReadonlySet<string> = new Set([
  'caseLevel',
  'numericOrdering',
]);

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

/** Whether a collation is the `simple` one, which MongoDB reports as no collation. */
export function isSimpleCollation(value: { readonly locale: string } | undefined): boolean {
  return value?.locale === 'simple';
}

function writtenContent(collation: { readonly locale: string }): string {
  return canonicalize(
    Object.fromEntries(
      Object.entries<unknown>(collation).filter(
        ([option, value]) => value !== undefined && value !== USUAL_DEFAULTS.get(option),
      ),
    ),
  );
}

/** Whether two collations a contract writes are the same to MongoDB: `simple` is the same as none, and an option written with its usual default is the same as one left out. In the few locales with another default for an option, such as `backwards` in `fr_CA`, that takes two collations that differ in it for the same. */
export function writtenCollationsMatch(
  first: { readonly locale: string } | undefined,
  second: { readonly locale: string } | undefined,
): boolean {
  const a = isSimpleCollation(first) ? undefined : first;
  const b = isSimpleCollation(second) ? undefined : second;
  if (a === undefined || b === undefined) return a === b;
  return writtenContent(a) === writtenContent(b);
}
