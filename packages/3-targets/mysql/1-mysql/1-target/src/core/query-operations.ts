import {
  numericOperationEntry,
  type SqlFamilyQueryOperationEntry,
} from '@internal/sql-relational-core/query-operations';
import { MYSQL_DECIMAL_CODEC_ID, MYSQL_DOUBLE_CODEC_ID } from './codec-ids';

export function mysqlQueryOperations(): {
  readonly divide: SqlFamilyQueryOperationEntry;
  readonly integerDivide: SqlFamilyQueryOperationEntry;
} {
  return {
    divide: numericOperationEntry('divide', '({{self}} / {{arg0}})', (codecId) =>
      codecId === MYSQL_DOUBLE_CODEC_ID ? MYSQL_DOUBLE_CODEC_ID : MYSQL_DECIMAL_CODEC_ID,
    ),
    integerDivide: numericOperationEntry('integerDivide', '({{self}} DIV {{arg0}})'),
  };
}
