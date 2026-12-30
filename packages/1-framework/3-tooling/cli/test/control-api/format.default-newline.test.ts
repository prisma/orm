import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaConfig } from '@internal/config/config-types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { executeFormat } from '../../src/control-api/operations/format';

/**
 * Stands in for Windows, whose line ending is CRLF, so the test fails on any machine if
 * `contract format` takes its default line ending from the operating system again.
 */
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  EOL: '\r\n',
}));

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'psl-format-newline-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('writes LF line endings when the config names none, as the language server does', async () => {
  const inputPath = join(dir, 'schema.prisma');
  await writeFile(inputPath, 'model    User{id Int @id\nname String}\n', 'utf-8');
  const config = {
    contract: {
      source: { format: 'psl', inputs: [inputPath], load: () => {} },
      output: join(dir, 'contract.json'),
    },
  } as unknown as PrismaConfig;

  const result = await executeFormat({ config, cwd: dir });

  expect(result.ok).toBe(true);
  expect(await readFile(inputPath, 'utf-8')).toBe(
    'model User {\n  id   Int    @id\n  name String\n}\n',
  );
});
