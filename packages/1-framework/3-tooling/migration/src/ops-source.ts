import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'pathe';
import type { OpsSource } from './formats/ops-source/v1';
import { parseOpsSourceDocument, printOpsSourceDocument } from './formats/ops-source/versions';
import { MIGRATION_TS_FILE } from './io';
import { isSameProgram } from './same-program';

const OPS_SOURCE_FILE = 'ops.source.json';

/** Writes the `migration.ts` that `ops.json` was written from beside it. Call it after `ops.json` and `migration.json` are written. */
export async function writeOpsSource(packageDir: string, source: OpsSource): Promise<void> {
  const document = JSON.stringify(printOpsSourceDocument(source), null, 2);
  await writeFile(join(packageDir, OPS_SOURCE_FILE), `${document}\n`);
}

/** Deletes `ops.source.json`, so that `ops.json` is not compared with `migration.ts`. Returns whether there was one. */
export async function deleteOpsSource(packageDir: string): Promise<boolean> {
  const path = join(packageDir, OPS_SOURCE_FILE);
  if (!existsSync(path)) return false;
  await rm(path);
  return true;
}

/** `'unreadable'`: `ops.source.json` is damaged or cannot be opened, so nothing can be said about `migration.ts`. */
export type OpsSourceComparison = 'unchanged' | 'changed' | 'unreadable';

/**
 * Compares `migration.ts` in `packageDir` with the text that the `ops.json` of the migration `migrationHash` was written from, apart from its formatting. It compares the two as text and runs neither. It answers `'unchanged'` when there is nothing to compare: one of the files is missing, or `ops.source.json` is about another `ops.json`, is in a newer format version, or holds a text that does not parse.
 */
export async function compareWithOpsSource(
  packageDir: string,
  migrationHash: string,
): Promise<OpsSourceComparison> {
  const storedPath = join(packageDir, OPS_SOURCE_FILE);
  const [stored, current] = await Promise.all([
    textOf(storedPath),
    textOf(join(packageDir, MIGRATION_TS_FILE)),
  ]);
  if (current === undefined) return 'unchanged';
  if (stored === undefined) return existsSync(storedPath) ? 'unreadable' : 'unchanged';
  const source = parseOpsSourceDocument(parsedJson(stored));
  if (source === 'damaged') return 'unreadable';
  if (source === 'newer' || source.migrationHash !== migrationHash) return 'unchanged';
  return (await isSameProgram({ stored: source.migrationTs, current })) ? 'unchanged' : 'changed';
}

async function textOf(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf-8');
  } catch {
    return undefined;
  }
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
