import { defineConfig, prisma7Schema } from '@prisma/orm-postgres/config';

export default defineConfig({ contract: prisma7Schema('./legacy') });
