import type { SqlIndexElements } from '@internal/sql-schema-ir/types';
import { quoteIdentifier } from '@internal/target-postgres/sql-utils';
import { InternalError } from '@internal/utils/internal-error';

export interface IntrospectedIndexElement {
  readonly attname: string | null;
  readonly elementDef: string | null;
  readonly sortOptions: number;
}

/** PostgreSQL's per-column reprint omits DESC and NULLS ordering. */
function ordering(options: number): string {
  if (!Number.isInteger(options) || options < 0 || options > 3) {
    throw new InternalError(`Unexpected PostgreSQL index ordering flags: ${options}`);
  }
  const descending = (options & 1) !== 0;
  const nullsFirst = (options & 2) !== 0;
  return `${descending ? ' DESC' : ''}${
    descending === nullsFirst ? '' : nullsFirst ? ' NULLS FIRST' : ' NULLS LAST'
  }`;
}

export function introspectedIndexElements(
  elements: readonly IntrospectedIndexElement[],
): SqlIndexElements {
  const containsExpression = elements.some((element) => element.attname === null);
  if (!containsExpression && elements.every((element) => element.sortOptions === 0)) {
    return {
      columns: Object.freeze(
        elements.flatMap((element) => (element.attname === null ? [] : [element.attname])),
      ),
    };
  }
  return {
    expression: elements
      .map((element) => {
        // Mixed expression indexes keep PostgreSQL's reprint for every element.
        // Ordered column indexes use the same quoted names as Prisma 7 import.
        const body = containsExpression
          ? element.elementDef
          : element.attname === null
            ? null
            : quoteIdentifier(element.attname);
        if (body === null)
          throw new InternalError('An introspected index element has no definition');
        return `${body}${ordering(element.sortOptions)}`;
      })
      .join(', '),
  };
}
