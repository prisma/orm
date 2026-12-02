import { sqliteAdapterCapabilities } from '@internal/adapter-sqlite/adapter';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { defineConfig as ormConfig } from '@internal/sqlite/config';
import { SQLITE_INTEGER_CODEC_ID, SQLITE_TEXT_CODEC_ID } from '@internal/target-sqlite/codec-ids';
import sqlitePackRef from '@internal/target-sqlite/pack';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { definePrismaConfig } from '@prisma/cli-engine';

const requiredCapabilities = sqliteAdapterCapabilities.filter(
  (capability) => capability !== 'db.returning' && capability !== 'db.insertOnConflictTarget',
);

const orm = ormConfig({ contract: './contract.prisma', output: 'generated' });

export default definePrismaConfig({
  orm: {
    ...orm,
    contract: {
      ...orm.contract,
      ...prismaContract('./contract.prisma', {
        output: 'generated/contract.json',
        target: sqlitePackRef,
        createNamespace: sqliteCreateNamespace,
        enumInferenceCodecs: { text: SQLITE_TEXT_CODEC_ID, int: SQLITE_INTEGER_CODEC_ID },
        requiredCapabilities,
      }),
    },
  },
});
