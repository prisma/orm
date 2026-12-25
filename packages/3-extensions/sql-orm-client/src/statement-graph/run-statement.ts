import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { rowsOnFirstRead } from '../collection-runtime';
import type { StorageRow } from './edge';
import type { Executed, Run, StatementAst } from './node';

export function executeStatement(ast: StatementAst, run: Run): Executed {
  return ast.kind === 'select' || ast.returning !== undefined ? run.query(ast) : run.execute(ast);
}

export function rowsResult(rows: readonly StorageRow[]): AsyncIterableResult<StorageRow> {
  return new AsyncIterableResult(rowsOnFirstRead(() => rows));
}
