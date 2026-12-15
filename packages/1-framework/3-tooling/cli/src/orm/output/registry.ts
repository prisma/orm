import type { Type } from 'arktype';
import { migrationRefListOutput } from './ref';

/** Every result command's result type, by the command's path. The schema files are written from these. */
export const ormOutputTypes: Readonly<Record<string, Type>> = {
  'migration ref list': migrationRefListOutput,
};
