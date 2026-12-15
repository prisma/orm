import mongoAdapter from '@internal/adapter-mongo/control';
import { defineConfig as ormConfig } from '@internal/config/config-types';
import mongoDriver from '@internal/driver-mongo/control';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    family: mongoFamilyDescriptor,
    target: mongoTargetDescriptor,
    adapter: mongoAdapter,
    driver: mongoDriver,
    extensions: [],
    contract: {
      source: {
        format: 'typescript',
        load: async () => ({ ok: true, value: {} }),
      },
      output: 'output/contract.json',
      typesModule: '@internal/mongo/contract-types',
    },
    db: {
      connection: '{{MONGO_URI}}',
    },
  }),
});
