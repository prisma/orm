import { rm, writeFile } from 'node:fs/promises';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIsInitStarter } from '../../src/orm/contract/init-starter';
import type { ImportFromProject, ProjectImport } from '../../src/orm/project-modules';
import { createTestProjectDir } from '../utils/test-project-dir';

const STARTER = '// use prisma-8\n\nmodel User {\n  id Int @id\n}\n';

function contribution(starterContract: () => string): Record<string, unknown> {
  return {
    label: 'Test',
    configModule: '@prisma/orm-postgres/config',
    peerPackages: [],
    authoringModes: ['psl'],
    starterContract,
    contractSample: () => '',
    databaseFile: () => '',
    envExample: () => '',
    quickReference: () => '',
  };
}

function importing(result: () => Promise<ProjectImport>): ImportFromProject {
  return () => result();
}

let dir: string;
let path: string;

beforeEach(async () => {
  dir = createTestProjectDir('orm-init-starter');
  path = join(dir, 'contract.prisma');
  await writeFile(path, STARTER, 'utf-8');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('createIsInitStarter', () => {
  it('matches the starter a target package produces', async () => {
    const isStarter = createIsInitStarter(
      importing(async () => ({ kind: 'loaded', module: { default: contribution(() => STARTER) } })),
    );

    expect(await isStarter(path, dir)).toBe(true);
  });

  it.each<[string, ImportFromProject]>([
    ['resolving the package throws', importing(() => Promise.reject(new Error('no exports')))],
    [
      'the module does not load',
      importing(async () => ({ kind: 'unloadable', cause: new Error('throws on load') })),
    ],
    [
      'the module is not an init contribution',
      importing(async () => ({ kind: 'loaded', module: { default: { label: 'Test' } } })),
    ],
    [
      'starterContract throws',
      importing(async () => ({
        kind: 'loaded',
        module: {
          default: contribution(() => {
            throw new Error('broken starter');
          }),
        },
      })),
    ],
  ])('counts it as no match when %s', async (_case, importFromProject) => {
    expect(await createIsInitStarter(importFromProject)(path, dir)).toBe(false);
  });
});
