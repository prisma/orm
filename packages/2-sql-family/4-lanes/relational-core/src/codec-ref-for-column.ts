import type { JsonValue } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import { modelSourceNamed } from '@internal/sql-contract/family-wiring';
import { nonEmptyTypeParams, type SqlStorage } from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';

/**
 * Derive the canonical {@link CodecRef} for a column of a table or view against a {@link SqlStorage}. This is the build-time path every column-bound `ParamRef` / `ProjectionItem` uses to stamp its `codec` slot before the AST is handed to the runtime — the runtime resolver then materialises a memoised {@link import('@internal/sql-relational-core/ast').Codec} for the same `CodecRef` via `forCodecRef`.
 *
 * Resolution rules over the column:
 *
 * - `typeParams` column → `{codecId, typeParams}` from the column itself.
 * - non-parameterized column → `{codecId}` with `typeParams` undefined.
 *
 * Returns `undefined` when the table, view or column is unknown.
 *
 * `namespaceId` leads the coordinate args and is always supplied: every table and view sits in an explicit namespace, and is looked up in that one only.
 */
export function codecRefForStorageColumn(
  storage: SqlStorage,
  namespaceId: string,
  sourceName: string,
  columnName: string,
): CodecRef | undefined {
  const columns = modelSourceNamed(storage, namespaceId, sourceName)?.columns;
  if (columns === undefined || !Object.hasOwn(columns, columnName)) return undefined;
  const columnDef = columns[columnName];
  if (!columnDef) return undefined;
  const typeParams = nonEmptyTypeParams(columnDef.typeParams);
  const params =
    typeParams === undefined
      ? {}
      : {
          typeParams: blindCast<
            JsonValue,
            'column typeParams is a validated contract record; its values are JSON-serialisable'
          >(typeParams),
        };
  return columnDef.many
    ? { codecId: columnDef.codecId, ...params, many: true }
    : { codecId: columnDef.codecId, ...params };
}
