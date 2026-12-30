import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import { CUBE_CODEC_ID } from '../core/constants';

/**
 * A `cube` column: a point or box in any number of dimensions.
 *
 * @example
 * ```typescript
 * position: field.column(cube())
 * ```
 */
export function cube(): ColumnTypeDescriptor<typeof CUBE_CODEC_ID> {
  return { codecId: CUBE_CODEC_ID } as const;
}
