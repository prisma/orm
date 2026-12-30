import type { ContractSourceContext } from '@internal/config/config-types';
import type { ControlStack } from '@internal/framework-components/control';
import { postgres18, postgresDriver } from '@internal/postgres/config';
import { contractSourceContextFromControlStack } from '@internal/psl-parser/test';

/** The capabilities a PostgreSQL Prisma schema contract lists in these tests: version 18's and the driver's, as `init` writes them. */
export const postgresPslCapabilities = [...postgres18, ...postgresDriver];

/** The context a PostgreSQL Prisma schema contract is interpreted with. */
export function postgresPslContext(stack: ControlStack): ContractSourceContext {
  return contractSourceContextFromControlStack(stack);
}
