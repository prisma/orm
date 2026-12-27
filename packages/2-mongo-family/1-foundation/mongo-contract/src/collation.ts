import { canonicalize } from './canonicalize';

/** The collation flags whose default is `false` for every locale. */
export const FALSE_BY_DEFAULT_COLLATION_FLAGS: ReadonlySet<string> = new Set([
  'caseLevel',
  'numericOrdering',
]);

/** The other collation options whose default is the same for every locale, with that default. */
const DEFAULT_FOR_EVERY_LOCALE: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['strength', 3],
  ['maxVariable', 'punct'],
]);

/** Whether a collation is the `simple` one, which MongoDB reports as no collation. */
export function isSimpleCollation(value: { readonly locale: string } | undefined): boolean {
  return value?.locale === 'simple';
}

function writtenContent(collation: { readonly locale: string }): string {
  return canonicalize(
    Object.fromEntries(
      Object.entries<unknown>(collation).filter(
        ([option, value]) =>
          value !== undefined &&
          !(value === false && FALSE_BY_DEFAULT_COLLATION_FLAGS.has(option)) &&
          value !== DEFAULT_FOR_EVERY_LOCALE.get(option),
      ),
    ),
  );
}

/** Whether two collations a contract writes are the same to MongoDB: `simple` is the same as none, and an option written with a default that holds for every locale is the same as one left out. An option whose default depends on the locale, such as `caseFirst`, counts as different when only one of the two writes it. */
export function writtenCollationsMatch(
  first: { readonly locale: string } | undefined,
  second: { readonly locale: string } | undefined,
): boolean {
  const a = isSimpleCollation(first) ? undefined : first;
  const b = isSimpleCollation(second) ? undefined : second;
  if (a === undefined || b === undefined) return a === b;
  return writtenContent(a) === writtenContent(b);
}
