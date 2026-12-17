import { defineConfig, postgres18, postgresDriver } from '@prisma/orm-postgres/config';

export default defineConfig({
  contract: { path: './schema.psl', requiredCapabilities: [...postgres18, ...postgresDriver] },
});
