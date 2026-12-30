import type { Type } from 'arktype';
import {
  contractEmitOutput,
  contractFormatOutput,
  contractInferOutput,
  contractPrintOutput,
} from './contract';
import { dbInitOutput, dbMigrateOutput, dbUpdateOutput } from './db';
import { dbSchemaOutput, dbSignOutput, dbVerifyOutput } from './db-check';
import { ormInitOutput } from './init';
import {
  migrationCheckOutput,
  migrationGraphOutput,
  migrationListOutput,
  migrationLogOutput,
  migrationNewOutput,
  migrationPlanOutput,
  migrationShowOutput,
  migrationStatusOutput,
} from './migration';
import {
  migrationRefDeleteOutput,
  migrationRefInvariantAddOutput,
  migrationRefInvariantDeleteOutput,
  migrationRefListOutput,
  migrationRefPolicyEditOutput,
  migrationRefPolicyShowOutput,
  migrationRefSetOutput,
} from './ref';

/** Every result command's result type, by the command's path. The schema files are written from these. */
export const ormOutputTypes: Readonly<Record<string, Type>> = {
  'contract emit': contractEmitOutput,
  'contract format': contractFormatOutput,
  'contract infer': contractInferOutput,
  'contract print': contractPrintOutput,
  'db init': dbInitOutput,
  'db migrate': dbMigrateOutput,
  'db schema': dbSchemaOutput,
  'db sign': dbSignOutput,
  'db update': dbUpdateOutput,
  'db verify': dbVerifyOutput,
  'migration check': migrationCheckOutput,
  'migration graph': migrationGraphOutput,
  'migration list': migrationListOutput,
  'migration log': migrationLogOutput,
  'migration new': migrationNewOutput,
  'migration plan': migrationPlanOutput,
  'migration ref delete': migrationRefDeleteOutput,
  'migration ref invariant add': migrationRefInvariantAddOutput,
  'migration ref invariant delete': migrationRefInvariantDeleteOutput,
  'migration ref list': migrationRefListOutput,
  'migration ref policy delete': migrationRefPolicyEditOutput,
  'migration ref policy set': migrationRefPolicyEditOutput,
  'migration ref policy show': migrationRefPolicyShowOutput,
  'migration ref set': migrationRefSetOutput,
  'migration show': migrationShowOutput,
  'migration status': migrationStatusOutput,
  'orm init': ormInitOutput,
};
