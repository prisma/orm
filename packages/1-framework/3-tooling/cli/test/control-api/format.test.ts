import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaConfig } from '@internal/config/config-types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeFormat } from '../../src/control-api/operations/format';

function mockConfig(overrides: Record<string, unknown>) {
  return overrides as unknown as PrismaConfig;
}

function pslConfig(
  inputPath: string,
  formatter?: { indent?: number | 'tab'; newline?: 'LF' | 'CRLF' },
) {
  return mockConfig({
    contract: {
      source: { format: 'psl', inputs: [inputPath], load: () => {} },
      output: join(inputPath, '..', 'contract.json'),
    },
    ...(formatter ? { formatter } : {}),
  });
}

function pslConfigMulti(inputPaths: readonly string[]) {
  return mockConfig({
    contract: {
      source: { format: 'psl', inputs: [...inputPaths], load: () => {} },
      output: join(inputPaths[0] ?? '.', '..', 'contract.json'),
    },
  });
}

const MESSY_PSL = 'model    User{id Int @id\nname String}\n';
const FORMATTED_PSL = `model User {
  id   Int    @id
  name String
}
`;

describe('executeFormat', () => {
  let tmpDir = '';

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'psl-format-'));
  });

  afterEach(async () => {
    if (tmpDir.length > 0) {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('formats a psl source file in place', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, MESSY_PSL, 'utf-8');

    const result = await executeFormat({
      config: pslConfig(inputPath),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    expect(await readFile(inputPath, 'utf-8')).toBe(FORMATTED_PSL);
  });

  it('writes LF line endings when the config names none, as the language server does', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, MESSY_PSL, 'utf-8');

    const result = await executeFormat({ config: pslConfig(inputPath), cwd: tmpDir });

    expect(result.ok).toBe(true);
    expect(await readFile(inputPath, 'utf-8')).toBe(FORMATTED_PSL);
  });

  it('writes the line endings the config names', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, MESSY_PSL, 'utf-8');

    const result = await executeFormat({
      config: pslConfig(inputPath, { newline: 'CRLF' }),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    expect(await readFile(inputPath, 'utf-8')).toBe(FORMATTED_PSL.replaceAll('\n', '\r\n'));
  });

  it('leaves a typescript source untouched', async () => {
    const inputPath = join(tmpDir, 'contract.ts');
    const original = 'export const x = 1;\n';
    await writeFile(inputPath, original, 'utf-8');

    const result = await executeFormat({
      config: mockConfig({
        contract: {
          source: { format: 'typescript', inputs: [inputPath], load: () => {} },
          output: join(tmpDir, 'contract.json'),
        },
      }),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.formatted).toBe(false);
    }
    expect(await readFile(inputPath, 'utf-8')).toBe(original);
  });

  it('leaves a .prisma input of a typescript source untouched', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, MESSY_PSL, 'utf-8');

    const result = await executeFormat({
      config: mockConfig({
        contract: {
          source: { format: 'typescript', inputs: [inputPath], load: () => {} },
          output: join(tmpDir, 'contract.json'),
        },
      }),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.formatted).toBe(false);
    }
    expect(await readFile(inputPath, 'utf-8')).toBe(MESSY_PSL);
  });

  it('refuses unparseable psl without writing a partial file', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    const broken = 'model {{{ broken\n';
    await writeFile(inputPath, broken, 'utf-8');

    const result = await executeFormat({
      config: pslConfig(inputPath),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(false);
    expect(await readFile(inputPath, 'utf-8')).toBe(broken);
  });

  it('parses the files with the parser options the source declares', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, 'view ActiveUsers {\nid Int @unique\nemail   String\n}\n', 'utf-8');

    const result = await executeFormat({
      config: mockConfig({
        contract: {
          source: {
            format: 'psl',
            inputs: [inputPath],
            parserOptions: { grammar: 'prisma-7' },
            load: () => {},
          },
          output: join(tmpDir, 'contract.json'),
        },
      }),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    expect(await readFile(inputPath, 'utf-8')).toBe(
      'view ActiveUsers {\n  id    Int    @unique\n  email String\n}\n',
    );
  });

  it('formats every resolvedInputs member, not just the first', async () => {
    const a = join(tmpDir, 'a.prisma');
    const b = join(tmpDir, 'b.prisma');
    await writeFile(a, MESSY_PSL, 'utf-8');
    await writeFile(b, MESSY_PSL, 'utf-8');

    const result = await executeFormat({
      config: pslConfigMulti([a, b]),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ formatted: true, paths: [a, b] });
    }
    expect(await readFile(a, 'utf-8')).toBe(FORMATTED_PSL);
    expect(await readFile(b, 'utf-8')).toBe(FORMATTED_PSL);
  });

  it('formats every .prisma file under an input that is a directory', async () => {
    const dir = join(tmpDir, 'schema');
    await mkdir(join(dir, 'nested'), { recursive: true });
    const a = join(dir, 'a.prisma');
    const b = join(dir, 'nested', 'b.prisma');
    await writeFile(a, MESSY_PSL, 'utf-8');
    await writeFile(b, MESSY_PSL, 'utf-8');
    await writeFile(join(dir, 'notes.txt'), 'model    X{', 'utf-8');

    const result = await executeFormat({ config: pslConfig(dir), cwd: tmpDir });

    expect(result.ok && result.value).toEqual({ formatted: true, paths: [a, b] });
    expect(await readFile(a, 'utf-8')).toBe(FORMATTED_PSL);
    expect(await readFile(b, 'utf-8')).toBe(FORMATTED_PSL);
    expect(await readFile(join(dir, 'notes.txt'), 'utf-8')).toBe('model    X{');
  });

  it('keeps formatting remaining members after one fails to read', async () => {
    const a = join(tmpDir, 'a.prisma');
    const missing = join(tmpDir, 'missing.prisma');
    const c = join(tmpDir, 'c.prisma');
    await writeFile(a, MESSY_PSL, 'utf-8');
    await writeFile(c, MESSY_PSL, 'utf-8');

    const result = await executeFormat({
      config: pslConfigMulti([a, missing, c]),
      cwd: tmpDir,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('CONTRACT.SOURCE_LOAD_FAILED');
      expect(result.failure.fix).toContain(missing);
    }
    expect(await readFile(a, 'utf-8')).toBe(FORMATTED_PSL);
    expect(await readFile(c, 'utf-8')).toBe(FORMATTED_PSL);
  });

  it('returns a structured error when write-back fails', async () => {
    const inputPath = join(tmpDir, 'schema.prisma');
    await writeFile(inputPath, MESSY_PSL, 'utf-8');
    await chmod(inputPath, 0o444);

    try {
      const result = await executeFormat({
        config: pslConfig(inputPath),
        cwd: tmpDir,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.message).toBe('Failed to write formatted contract source file');
      }
      expect(await readFile(inputPath, 'utf-8')).toBe(MESSY_PSL);
    } finally {
      await chmod(inputPath, 0o644);
    }
  });
});
