import * as errs from '@prisma/orm-framework/utils/invariant-error';
import type * as ddl from '@prisma/orm-target-postgres/target/ddl';
import type * as rt from '@prisma/orm-family-sql/runtime';
export * from '@prisma/orm-family-sql/relational-core/functions';
export * from '@prisma/orm-framework/utils/invariant-error';
import '@prisma/orm-family-sql/contract-emitter';
import { /* {note} */ InvariantError as Bug } from '@prisma/orm-framework/utils/invariant-error';
import type { LoweredPreparedStatement } from '@prisma/orm-family-sql/runtime';
import { planIssues } from '@prisma/orm-target-postgres/target';
import { Migration } from '@prisma/orm-target-postgres/target/migration';
import { validateSqlContractFully } from '@prisma/orm-family-sql/contract';
import { checkSqlDefaultText } from '@prisma/orm-family-sql/family/control';

vi.mock('@prisma/orm-toolchain/cli/init-output');
vi.mock('@prisma/orm-family-sql/relational-core/middleware', () => ({}));
jest.mock('@prisma/orm-framework/utils/invariant-error');
export const tokenizer = await import('@prisma/orm-framework/psl-parser/tokenizer');
export const errors = await import('@prisma/orm-framework/utils/invariant-error');
export type Lowered = import('@prisma/orm-family-sql/runtime').LoweredPreparedStatement;

export function isBug(error: unknown): boolean {
  return error instanceof errs.InvariantError || error instanceof Bug;
}
export type Operation = ddl.RlsPolicyOperation;
export type Statement = rt.LoweredPreparedStatement | LoweredPreparedStatement;
export const plan = [planIssues, Migration, checkSqlDefaultText, validateSqlContractFully];
vi.mock('@prisma/orm-family-sql/runtime', () => ({ PreparedStatementInternals: {} }));
import type { SelectAst } from '@prisma/orm-family-sql/relational-core/ast';
import type { MigrationMetadata } from '@prisma/orm-framework/components/control';
import type { emit } from '@prisma/orm-toolchain/emitter';
export type Moved = SelectAst | MigrationMetadata | typeof emit;
