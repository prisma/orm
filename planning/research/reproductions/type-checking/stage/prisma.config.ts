import { definePrismaConfig } from '/home/dev/orca/workspaces/orm/old-records-backslashes/test/prisma-bin/config.mjs';
import { defineConfig } from '/home/dev/orca/workspaces/orm/old-records-backslashes/packages/9-public/@prisma/orm-mongo/dist/config.mjs';
export default definePrismaConfig({orm: defineConfig({contract:'./contract.prisma'})});