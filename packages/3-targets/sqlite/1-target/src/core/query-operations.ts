import {
  numericOperationEntry,
  type SqlFamilyQueryOperationEntry,
} from '@internal/sql-relational-core/query-operations';
import { SQLITE_REAL_CODEC_ID } from './codec-ids';

export function sqliteQueryOperations(): {
  readonly divide: SqlFamilyQueryOperationEntry;
  readonly integerDivide: SqlFamilyQueryOperationEntry;
} {
  return {
    divide: numericOperationEntry(
      'divide',
      '(CAST({{self}} AS REAL) / {{arg0}})',
      () => SQLITE_REAL_CODEC_ID,
    ),
    integerDivide: numericOperationEntry('integerDivide', '({{self}} / CAST({{arg0}} AS INTEGER))'),
  };
}
