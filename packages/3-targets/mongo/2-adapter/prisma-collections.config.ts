/**
 * Authoring config for the contract space of Prisma's own collections, which the MongoDB target package carries on its control descriptor. It lives here, not in the target package, because a config names an adapter and this adapter already depends on the target. It writes into the target package: `pnpm emit:prisma-collections` emits `../1-target/src/contract.{json,d.ts}`, and a migration's `migration.ts` re-emits its `ops.json` and `migration.json` with
 * `pnpm exec tsx ../1-target/migrations/<dir>/migration.ts --config prisma-collections.config.ts`.
 */

import { defineConfig as ormConfig } from '@internal/config/config-types';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { mongoContract } from '@internal/mongo-contract-psl/provider';
import { MONGO_INT32_CODEC_ID, MONGO_STRING_CODEC_ID } from '@internal/target-mongo/codec-ids';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import mongoTargetPack from '@internal/target-mongo/pack';
import { definePrismaConfig } from '@prisma/cli-engine';
import mongoAdapter from './src/exports/control';

export default definePrismaConfig({
  orm: ormConfig({
    family: mongoFamilyDescriptor,
    target: mongoTargetDescriptor,
    adapter: mongoAdapter,
    contract: {
      ...mongoContract('../1-target/src/contract.prisma', {
        target: mongoTargetPack,
        output: '../1-target/src/contract.json',
        enumInferenceCodecs: { text: MONGO_STRING_CODEC_ID, int: MONGO_INT32_CODEC_ID },
      }),
      typesModule: '#contract-types',
    },
    migrations: {
      dir: '../1-target/migrations',
      module: '@internal/target-mongo/migration',
    },
  }),
});
