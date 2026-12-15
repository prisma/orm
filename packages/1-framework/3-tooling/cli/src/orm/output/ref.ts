import { type } from 'arktype';
import { refOutput } from './shapes';

export const migrationRefListOutput = type({ refs: refOutput.array() });
export type MigrationRefListOutput = typeof migrationRefListOutput.infer;
