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

/** Deletes `ops.source.json`, so that `ops.json` is not compared with `migration.ts`. */
export async function deleteOpsSource(packageDir: string): Promise<void> {
  await rm(join(packageDir, OPS_SOURCE_FILE), { force: true });
}

/**
 * Whether `migration.ts` in `packageDir` changed since the `ops.json` of the migration `migrationHash` was written from it, apart from its formatting. It compares the two as text and runs neither. When it cannot tell, because a file is missing or unreadable or `ops.source.json` is about another `ops.json`, the answer is no.
 */
export async function isOpsOutOfDate(packageDir: string, migrationHash: string): Promise<boolean> {
  const [stored, current] = await Promise.all([
    textOf(join(packageDir, OPS_SOURCE_FILE)),
    textOf(join(packageDir, MIGRATION_TS_FILE)),
  ]);
  if (stored === undefined || current === undefined) return false;
  const source = parseOpsSourceDocument(parsedJson(stored));
  if (source === undefined || source.migrationHash !== migrationHash) return false;
  return !(await isSameProgram({ stored: source.migrationTs, current }));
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
