import type { ProjectionItem } from '@internal/sql-relational-core/ast';

/** Where the relational core keeps what was made from a list of columns that many queries share. Its `madeFromColumns` says what may not change, because the two packages can be installed in different patch versions. */
const madeFromColumns = Symbol.for('@prisma/made-from-columns');

/**
 * What `render` returns. For a list of columns that queries share, it is called once for each `use` of the list, because such a list holds plain columns only and its text depends on nothing else.
 */
export function renderedOnce(
  columns: ReadonlyArray<ProjectionItem>,
  use: 'postgres select' | 'postgres returning',
  render: () => string,
): string {
  const made: unknown = Reflect.get(columns, madeFromColumns);
  if (!(made instanceof Map)) return render();
  const known: unknown = made.get(use);
  if (typeof known === 'string') return known;
  const text = render();
  made.set(use, text);
  return text;
}
