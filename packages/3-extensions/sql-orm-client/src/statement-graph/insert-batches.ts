import {
  type AnyParamRef,
  collectOrderedParamRefs,
  type InsertAst,
} from '@internal/sql-relational-core/ast';
import { ormError } from '../orm-errors';

/**
 * Split before graph execution so every physical INSERT is visible to the graph's
 * transaction decision. Payload values are shared by all rows and each contributes
 * one parameter, including when it replaces a value supplied by the caller.
 */
export function batchInsertStatements(
  ast: InsertAst,
  maxBindParameters: number | undefined,
  payloadColumns: ReadonlySet<string> = new Set(),
): readonly InsertAst[] {
  if (maxBindParameters === undefined) return [ast];

  const fixed = collectOrderedParamRefs(ast.withRows([]));
  let parameters = new Set(fixed);
  let rows: (typeof ast.rows)[number][] = [];
  const batches: InsertAst[] = [];

  for (const row of ast.rows) {
    const refs = new Set<AnyParamRef>();
    for (const [column, value] of Object.entries(row)) {
      if (payloadColumns.has(column)) continue;
      if (value.kind === 'param-ref' || value.kind === 'prepared-param-ref') {
        refs.add(value);
      } else if (value.kind === 'raw-expr') {
        for (const ref of value.collectParamRefs()) refs.add(ref);
      }
    }

    const added = () => [...refs].filter((ref) => !parameters.has(ref));
    let next = added();
    if (
      rows.length > 0 &&
      parameters.size + payloadColumns.size + next.length > maxBindParameters
    ) {
      batches.push(ast.withRows(rows));
      parameters = new Set(fixed);
      rows = [];
      next = added();
    }
    const parameterCount = parameters.size + payloadColumns.size + next.length;
    if (parameterCount > maxBindParameters) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `One insert row requires ${parameterCount} bind parameters, exceeding the adapter limit of ${maxBindParameters}`,
        { meta: { parameterCount, maxBindParameters } },
      );
    }
    for (const ref of next) parameters.add(ref);
    rows.push(row);
  }

  if (rows.length > 0) batches.push(ast.withRows(rows));
  return batches;
}
