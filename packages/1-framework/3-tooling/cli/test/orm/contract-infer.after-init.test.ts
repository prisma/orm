import { readFile, rm, writeFile } from 'node:fs/promises';
import type { MountedTree } from '@prisma/cli-engine';
import { createTestCli } from '@prisma/cli-engine/testing';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { createContractInferCommand } from '../../src/orm/contract/infer';
import { createIsInitStarter } from '../../src/orm/contract/init-starter';
import { importFromProject } from '../../src/orm/project-modules';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { createTestProjectDir } from '../utils/test-project-dir';

const INFERRED = '// use prisma-8\n\nmodel Account {\n  id Int @id\n}\n';

/** A contract file to edit while the database is read, as a user saving in an editor would. */
let editDuringIntrospection: string | undefined;

/** The real command, with a database double: the starter check is what is under test. */
const commands: MountedTree = {
  'contract infer': createContractInferCommand({
    createControlClient: () => ({
      introspect: vi.fn(async () => {
        if (editDuringIntrospection !== undefined) {
          const current = await readFile(editDuringIntrospection, 'utf-8').catch(() => '');
          await writeFile(editDuringIntrospection, `${current}\nmodel Mine {\n  id Int @id\n}\n`);
        }
        return { tables: [] };
      }),
      inferPslContract: vi.fn().mockResolvedValue({ kind: 'psl-document' }),
      providedCapabilities: vi.fn().mockReturnValue(undefined),
      getPslBlockDescriptors: vi.fn().mockReturnValue({}),
      close: vi.fn().mockResolvedValue(undefined),
    }),
    printPsl: () => INFERRED,
    isInitStarter: createIsInitStarter(importFromProject),
  }),
};

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };

function ormConfig(dir: string): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({}),
    },
    target: { ...DESCRIPTOR, kind: 'target', id: 'postgres' },
    adapter: { ...DESCRIPTOR, kind: 'adapter', id: 'pg' },
    driver: { ...DESCRIPTOR, kind: 'driver', id: 'pg-driver' },
    db: { connection: 'postgres://user:secret@localhost:5432/appdb' },
    contract: {
      source: { format: 'psl', inputs: [], load: () => ({}) },
      output: join(dir, 'src', 'prisma', 'contract.json'),
    },
  };
}

const dirs: string[] = [];

afterEach(async () => {
  editDuringIntrospection = undefined;
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function initialisedProject(): Promise<string> {
  const dir = createTestProjectDir('orm-infer-after-init');
  dirs.push(dir);
  const init = await createTestCli({ commands: BIN_COMMANDS, groups: BIN_GROUPS }).run(
    ['orm', 'init', '--target', 'postgres', '--authoring', 'psl', '--skip-install'],
    { cwd: dir },
  );
  expect(init.exitCode).toBe(0);
  return dir;
}

function infer(dir: string) {
  return createOrmTestCli({ commands, groups: BIN_GROUPS, orm: ormConfig(dir) }).run(
    ['contract', 'infer', '--json'],
    { cwd: dir },
  );
}

describe('contract infer after orm init', () => {
  it(
    'replaces the starter contract init wrote without asking',
    async () => {
      const dir = await initialisedProject();

      const run = await infer(dir);

      expect(run.exitCode).toBe(0);
      expect(await readFile(join(dir, 'src', 'prisma', 'contract.prisma'), 'utf-8')).toBe(INFERRED);
    },
    timeouts.coldTransformImport,
  );

  it(
    'asks before replacing the starter once it has been edited',
    async () => {
      const dir = await initialisedProject();
      const contractPath = join(dir, 'src', 'prisma', 'contract.prisma');
      const edited = `${await readFile(contractPath, 'utf-8')}\nmodel Mine {\n  id Int @id\n}\n`;
      await writeFile(contractPath, edited, 'utf-8');

      const run = await infer(dir);

      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CLI.CONSENT_REQUIRED',
          meta: { consentToken: 'src/prisma/contract.prisma' },
        },
      });
      expect(await readFile(contractPath, 'utf-8')).toBe(edited);
    },
    timeouts.coldTransformImport,
  );

  it(
    'asks before replacing a contract written while the database is read',
    async () => {
      const dir = await initialisedProject();
      const contractPath = join(dir, 'src', 'prisma', 'contract.prisma');
      await rm(contractPath);
      editDuringIntrospection = contractPath;

      const run = await infer(dir);

      expect(run.envelope).toMatchObject({ ok: false, error: { code: 'CLI.CONSENT_REQUIRED' } });
      expect(await readFile(contractPath, 'utf-8')).toContain('model Mine');
    },
    timeouts.coldTransformImport,
  );

  it(
    'asks before replacing the starter when it is edited while the database is read',
    async () => {
      const dir = await initialisedProject();
      const contractPath = join(dir, 'src', 'prisma', 'contract.prisma');
      editDuringIntrospection = contractPath;

      const run = await infer(dir);

      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'CLI.CONSENT_REQUIRED' },
      });
      expect(await readFile(contractPath, 'utf-8')).toContain('model Mine');
    },
    timeouts.coldTransformImport,
  );
});
