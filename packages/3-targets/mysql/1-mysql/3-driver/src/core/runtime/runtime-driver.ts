import type { SessionSettings } from '@internal/framework-components/components';
import type { RuntimeDriverDescriptor } from '@internal/framework-components/execution';
import { mysqlTargetDescriptorMetaRuntime } from '@internal/target-mysql/descriptor-meta-runtime';
import type { MysqlRuntimeTargetMeta } from '@internal/target-mysql/runtime';
import { ifDefined } from '@internal/utils/defined';
import { mysqlDriverCapabilities } from '../capabilities';
import { mysqlDriverDescriptorMetaFor } from '../descriptor-meta';
import { MYSQL_CHECK_VIOLATION_ERRORS } from '../normalize-error';
import {
  MysqlDriver,
  type MysqlDriverCreateOptions,
  type MysqlRuntimeDriver,
} from './mysql-driver';

export interface MysqlRuntimeDriverOptions<TargetId extends string> {
  /** The target's runtime metadata: its drivers carry its id and name it by its display name in their errors. */
  readonly target: Pick<MysqlRuntimeTargetMeta<TargetId>, 'targetId' | 'displayName'>;
  /** The error numbers the database reports a failed CHECK constraint with, which its drivers report with Postgres's SQLSTATE 23514. */
  readonly checkViolationErrors: readonly number[];
}

/** The runtime driver descriptor of MySQL, or of a target that extends it, with the literal keys of what its connection provides. */
export type MysqlRuntimeDriverDescriptor<TargetId extends string> = Omit<
  RuntimeDriverDescriptor<'sql', TargetId, MysqlDriverCreateOptions, MysqlRuntimeDriver<TargetId>>,
  'capabilities'
> & { readonly capabilities: typeof mysqlDriverCapabilities };

/** The runtime driver descriptor of MySQL, or of a target that extends it. */
export function createMysqlRuntimeDriverDescriptor<TargetId extends string>(
  options: MysqlRuntimeDriverOptions<TargetId>,
): MysqlRuntimeDriverDescriptor<TargetId> {
  const { targetId, displayName } = options.target;
  const server = { displayName, checkViolationErrors: options.checkViolationErrors };
  return {
    ...mysqlDriverDescriptorMetaFor(targetId),
    capabilities: mysqlDriverCapabilities,
    create(
      options?: MysqlDriverCreateOptions,
      sessionSettings?: SessionSettings,
    ): MysqlRuntimeDriver<TargetId> {
      return new MysqlDriver(
        { ...options, ...ifDefined('sessionSettings', sessionSettings) },
        targetId,
        server,
      );
    },
  };
}

const mysqlRuntimeDriverDescriptor = createMysqlRuntimeDriverDescriptor({
  target: mysqlTargetDescriptorMetaRuntime,
  checkViolationErrors: MYSQL_CHECK_VIOLATION_ERRORS,
});

export default mysqlRuntimeDriverDescriptor;
