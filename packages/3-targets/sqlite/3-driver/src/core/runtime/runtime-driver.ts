import type { RuntimeDriverDescriptor } from '@internal/framework-components/execution';
import { SqliteDriver, type SqliteRuntimeDriver } from '../../sqlite-driver';
import { sqliteDriverCapabilities } from '../capabilities';
import { sqliteDriverDescriptorMeta } from '../descriptor-meta';

export type { SqliteRuntimeDriver } from '../../sqlite-driver';

const sqliteRuntimeDriverDescriptor: Omit<
  RuntimeDriverDescriptor<'sql', 'sqlite', void, SqliteRuntimeDriver>,
  'capabilities'
> & { readonly capabilities: typeof sqliteDriverCapabilities } = {
  ...sqliteDriverDescriptorMeta,
  capabilities: sqliteDriverCapabilities,
  create(): SqliteRuntimeDriver {
    return new SqliteDriver();
  },
};

export default sqliteRuntimeDriverDescriptor;
