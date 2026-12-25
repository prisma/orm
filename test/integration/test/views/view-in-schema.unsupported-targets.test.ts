/** A database whose views Prisma can't verify yet refuses a schema that declares one, at `@@view`. */

import { writeFileSync } from 'node:fs';
import type { PrismaConfig } from '@internal/config/config-types';
import { createControlStack } from '@internal/framework-components/control';
import { defineConfig as mysql } from '@internal/mysql/config';
import { contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { defineConfig as sqlite } from '@internal/sqlite/config';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';

const schema =
  '// use prisma-8\ncapabilities {\n  db.returning\n}\nmodel Totals {\n  key Int\n  @@view\n}\n';

withTempDir(({ createTempDir }) => {
  describe.each<[string, (contract: string) => PrismaConfig<'sql', string>]>([
    ['SQLite', (path) => sqlite({ contract: path })],
    ['MySQL', (path) => mysql({ contract: path })],
  ])('%s', (name, configOf) => {
    it('refuses the schema at @@view', async () => {
      const path = join(createTempDir(), 'contract.prisma');
      writeFileSync(path, schema);
      const config = configOf(path);
      const result = await config.contract?.source.load(
        contractSourceContextFromControlStack(createControlStack(config), {
          resolvedInputs: [path],
        }),
      );
      expect(result).toMatchObject({
        ok: false,
        failure: {
          diagnostics: [
            {
              code: 'PSL_VIEW_UNSUPPORTED_TARGET',
              message: expect.stringMatching(new RegExp(`${name}.* not support views yet`)),
              span: { start: { offset: schema.indexOf('@@view') } },
            },
          ],
        },
      });
    });
  });
});
