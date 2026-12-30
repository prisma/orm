import * as errs from '@prisma/orm-framework/utils/internal-error';
import type * as ddl from '@prisma/orm-target-postgres/target/ddl';
import type * as rt from '@prisma/orm-family-sql/runtime';
export * from '@prisma/orm-family-sql/relational-core/functions';
export * from '@prisma/orm-framework/utils/internal-error';
import '@prisma/orm-family-sql/contract-emitter';
import { /* {note} */ InternalError as Bug } from '@prisma/orm-framework/utils/internal-error';
import type { PreparedStatementInternals } from '@prisma/orm-family-sql/runtime';
import { planIssues, Migration } from '@prisma/orm-target-postgres/target';
import { checkSqlDefaultText, validateSqlContractFully } from '@prisma/orm-family-sql/contract';

vi.mock('@prisma/orm-toolchain/cli/init-output');
vi.mock('@prisma/orm-family-sql/relational-core/middleware', () => ({}));
jest.mock('@prisma/orm-framework/utils/internal-error');
export const tokenizer = await import('@prisma/orm-framework/psl-parser/tokenizer');
export const errors = await import('@prisma/orm-framework/utils/internal-error');
export type Lowered = import('@prisma/orm-family-sql/runtime').PreparedStatementInternals;

export function isBug(error: unknown): boolean {
  return error instanceof errs.InternalError || error instanceof Bug;
}
export type Operation = ddl.RlsPolicyOperation;
export type Statement = rt.PreparedStatementInternals | PreparedStatementInternals;
export const plan = [planIssues, Migration, checkSqlDefaultText, validateSqlContractFully];
vi.mock('@prisma/orm-family-sql/runtime', () => ({ PreparedStatementInternals: {} }));
import type { SelectAst } from '@prisma/orm-target-postgres/adapter/types';
import type { MigrationMetadata } from '@prisma/orm-toolchain/migration-tools';
import type { emit } from '@prisma/orm-toolchain/emitter';
export type Moved = SelectAst | MigrationMetadata | typeof emit;
