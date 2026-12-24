import { definePrismaConfig } from '/home/dev/orca/workspaces/orm/missing-migration-error/test/prisma-bin/config.mjs';
import { defineConfig as ormConfig, prisma6Schema } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/config.mjs';
export default definePrismaConfig({ orm: ormConfig({ contract: process.env.SRC ?? prisma6Schema('./schema.prisma'), output: './out', db: { connection: process.env.URL! } }) });
