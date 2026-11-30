import * as errs from '@prisma/orm-framework/utils/invariant-error';
import type * as ddl from '@prisma/orm-target-postgres/target/ddl';
export * from '@prisma/orm-family-sql/relational-core/functions';
import '@prisma/orm-family-sql/contract-emitter';
import { /* {note} */ InvariantError as Bug } from '@prisma/orm-framework/utils/invariant-error';

vi.mock('@prisma/orm-toolchain/cli/init-output');
export const tokenizer = await import('@prisma/orm-framework/psl-parser/tokenizer');
export const errors = await import('@prisma/orm-toolchain/migration-tools/errors');

export function isBug(error: unknown): boolean {
  return error instanceof errs.InvariantError || error instanceof Bug;
}
export type Operation = ddl.RlsPolicyOperation;
