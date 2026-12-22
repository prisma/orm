import type { SqlRuntimeExtensionDescriptor } from '@prisma/orm-postgres/family-runtime';

const audit: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'audit',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  codecs: () => [],
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

export default audit;
