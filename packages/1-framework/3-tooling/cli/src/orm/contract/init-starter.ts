import { readFile } from 'node:fs/promises';
import {
  KNOWN_TARGET_PACKAGES,
  PRISMA_ORM_PACKAGE_KEYWORD,
} from '../../commands/init/target-packages';
import { declaredPackages, isInitContribution } from '../init-target-package';
import { keywordsOf } from '../package-manifest';
import { type ImportFromProject, installedManifest } from '../project-modules';

/** Whether the file at `path` is, byte for byte, a PSL starter contract `orm init` writes. */
export type IsInitStarter = (path: string, projectDir: string) => Promise<boolean>;

async function readOrUndefined(path: string): Promise<string | undefined> {
  return readFile(path, 'utf-8').catch(() => undefined);
}

async function carriesKeyword(projectDir: string, name: string): Promise<boolean> {
  const manifestPath = installedManifest(projectDir, name);
  const text = manifestPath === undefined ? undefined : await readOrUndefined(manifestPath);
  if (text === undefined) return false;
  try {
    return keywordsOf(JSON.parse(text)).includes(PRISMA_ORM_PACKAGE_KEYWORD);
  } catch {
    return false;
  }
}

/**
 * The packages whose init contribution could have written the starter: the listed target
 * packages, and each package the project declares that carries the Prisma ORM keyword.
 */
async function targetPackagesOf(projectDir: string): Promise<readonly string[]> {
  const declared = [...declaredPackages(projectDir).keys()];
  const keyworded = await Promise.all(
    declared.map(async (name) => ((await carriesKeyword(projectDir, name)) ? [name] : [])),
  );
  return [
    ...new Set([...KNOWN_TARGET_PACKAGES.map((entry) => entry.packageName), ...keyworded.flat()]),
  ];
}

function pslStarterOf(module: Record<string, unknown>): string | undefined {
  const contribution = module['default'];
  if (!isInitContribution(contribution) || !contribution.authoringModes.includes('psl')) {
    return undefined;
  }
  try {
    return contribution.starterContract('psl');
  } catch {
    return undefined;
  }
}

/**
 * Compares the file with the PSL starter of each installed target package's init contribution.
 * A file or package it cannot read, resolve or load counts as no match, so the caller asks
 * before overwriting.
 */
export function createIsInitStarter(importFromProject: ImportFromProject): IsInitStarter {
  return async (path, projectDir) => {
    const content = await readOrUndefined(path);
    if (content === undefined) return false;
    for (const packageName of await targetPackagesOf(projectDir)) {
      if ((await starterOf(importFromProject, projectDir, packageName)) === content) {
        return true;
      }
    }
    return false;
  };
}

async function starterOf(
  importFromProject: ImportFromProject,
  projectDir: string,
  packageName: string,
): Promise<string | undefined> {
  try {
    const entrypoint = await importFromProject(projectDir, `${packageName}/init`);
    return entrypoint.kind === 'loaded' ? pslStarterOf(entrypoint.module) : undefined;
  } catch {
    return undefined;
  }
}
