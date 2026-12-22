import type { DefaultRefusal } from '@internal/sql-contract-psl/resolution';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';

/** Why the column refused the value, as a phrase following `@default `. */
export function refusalReason(refusal: DefaultRefusal): string {
  const at = refusal.elementIndex === undefined ? '' : ` at element ${refusal.elementIndex + 1}`;
  switch (refusal.kind) {
    case 'unreadable':
      return `holds text${at} that this contract source does not read: ${refusal.message}`;
    case 'unknown-tag':
      return `holds a ${refusal.tag} literal${at}, which this stack does not register.`;
    case 'unwritable':
      return `holds a ${refusal.syntax} value${at}, which this target has no data type for.`;
    case 'not-a-list':
      return 'holds a single value on a list column, which takes a list literal.';
    case 'no-cast':
      return `holds a ${refusal.valueType} value${at}, which ${refusal.receivingType} has no cast from; ${describeCasts(refusal.casts)}.`;
    case 'no-list-cast':
      return `holds a list, which ${refusal.receivingType} has no cast from; ${describeCasts(refusal.casts)}.`;
    case 'no-element-cast':
      return `holds a ${refusal.valueType} value${at}, which the list cast of ${refusal.receivingType} does not take; it takes ${refusal.elementTypes.join(', ')}.`;
    case 'refused-by-column':
    case 'refused-by-codec':
      return `holds a value${at} that ${refusal.codecId} does not read: ${refusal.message}`;
    default: {
      const later: FutureCase = refusal.kind;
      throw new InvariantError(`A default refusal of kind "${later}" has no wording.`);
    }
  }
}

function describeCasts(casts: readonly string[]): string {
  return casts.length === 0 ? 'it casts from nothing' : `it casts from ${casts.join(', ')}`;
}
