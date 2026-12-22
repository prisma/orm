import type { ColumnTypeDescriptor } from '@internal/framework-components/codec';
import { LTREE_CODEC_ID } from '../core/constants';

/**
 * An `ltree` column: a path in a tree, such as `Top.Science.Astronomy`.
 *
 * @example
 * ```typescript
 * path: field.column(ltree())
 * ```
 */
export function ltree(): ColumnTypeDescriptor<typeof LTREE_CODEC_ID> {
  return { codecId: LTREE_CODEC_ID } as const;
}

export { ltreeColumn } from '../core/codecs';
