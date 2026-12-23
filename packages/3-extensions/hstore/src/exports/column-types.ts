import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import { HSTORE_CODEC_ID } from '../core/constants';

/**
 * An `hstore` column: a set of keys and text values.
 *
 * @example
 * ```typescript
 * attributes: field.column(hstore())
 * ```
 */
export function hstore(): ColumnTypeDescriptor<typeof HSTORE_CODEC_ID> {
  return { codecId: HSTORE_CODEC_ID } as const;
}
