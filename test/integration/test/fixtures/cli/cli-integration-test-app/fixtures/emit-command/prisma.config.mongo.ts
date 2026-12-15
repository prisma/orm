import mongoAdapter from '@internal/adapter-mongo/control';
import { defineConfig as ormConfig } from '@internal/config/config-types';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { mongoContract } from '@internal/mongo-contract-psl/provider';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import mongoTargetPack from '@internal/target-mongo/pack';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    family: mongoFamilyDescriptor,
    target: mongoTargetDescriptor,
    adapter: mongoAdapter,
    contract: {
      ...mongoContract('./contract.prisma', {
        target: mongoTargetPack,
        output: 'output/contract.json',
      }),
      typesModule: '@internal/mongo/contract-types',
    },
  }),
});
