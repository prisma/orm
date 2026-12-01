import { createSqlOperationsReader } from '@internal/family-sql/control';
import { type } from 'arktype';
import {
  ConstraintNameTakenJson,
  TableDependentsJson,
  TableHoldsOnlyColumnsJson,
  TableNameTakenJson,
} from './blocking-objects';
import type { MysqlPlanTargetDetails } from './planner-target-details';

export const MysqlTargetDetailsJson = type({
  '+': 'reject',
  objectType: "'table' | 'column' | 'unique' | 'index' | 'foreignKey'",
  name: 'string',
  'table?': 'string',
});

export const readMysqlOperations = createSqlOperationsReader<MysqlPlanTargetDetails>({
  targetDetails: MysqlTargetDetailsJson,
  stepMeta: type({
    'constraintNameTaken?': ConstraintNameTakenJson,
    'tableDependents?': TableDependentsJson,
    'tableHoldsOnlyColumns?': TableHoldsOnlyColumnsJson,
    'tableNameTaken?': TableNameTakenJson,
  }),
});
