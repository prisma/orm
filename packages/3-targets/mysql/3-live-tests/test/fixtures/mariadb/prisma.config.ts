import { mariadb10_11, mariadbDriver, defineConfig as ormConfig } from '@internal/mariadb/config';
import { definePrismaConfig } from '@prisma/cli-engine';

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: '../contract.prisma',
      requiredCapabilities: [...mariadb10_11, ...mariadbDriver],
    },
    output: 'generated',
  }),
});
