import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { join } from 'pathe';
import { writeContractSnapshot } from './contract-snapshot-store';
import { parseRefDocument, printRefDocument } from './formats/ref/versions';
import type { ContractSpaceHeadRef } from './read-contract-space-head-ref';
import { assertValidSpaceId, spaceRefsDirectory } from './space-layout';

/**
 * Inputs for {@link emitContractSpaceArtifacts}.
 *
 * - `contract` is the canonical contract value the framework just emitted
 *   for the space; it is serialised through {@link canonicalizeJson}, so
 *   it must be a JSON-compatible value (objects / arrays / primitives).
 *   Typed as `unknown` rather than the SQL-family `Contract<SqlStorage>`
 *   to keep `migration-tools` framework-neutral; SQL-family callers pass
 *   their typed value through unchanged.
 *
 * - `contractDts` is the pre-rendered `.d.ts` text. Rendering happens in
 *   the SQL family (which owns the codec / typemap input the renderer
 *   needs); this helper writes it through the snapshot store, which puts
 *   it on one line.
 *
 * - `headRef` is the head reference for the space.
 *   `invariants` are sorted alphabetically before serialisation so two
 *   callers passing the same set in different orders produce
 *   byte-identical `refs/head.json`.
 */
export interface ContractSpaceArtifactInputs {
  readonly contract: unknown;
  readonly contractDts: string;
  readonly headRef: ContractSpaceHeadRef;
}

/**
 * Emit the per-space artifacts — the head contract snapshot (written into
 * the migrations-root-wide `snapshots/` store, keyed by `headRef.hash`) and
 * `refs/head.json` — under `<projectMigrationsDir>/<spaceId>/`.
 *
 * The head contract snapshot is replaced when it differs from `contract`
 * (see {@link writeContractSnapshot}): the storage hash names only the
 * contract's `storage`, so a snapshot under the same hash can hold another
 * target, capabilities or profile hash, for example after the project
 * moves between targets that write the same storage, and the loader reads
 * the space's target and hashes from it. `refs/head.json` is
 * rewritten whenever the head it holds differs; a file that already holds the
 * same head, however it is formatted, is left alone.
 *
 * Path layout matches the convention in
 * [`spaceMigrationDirectory`](./space-layout.ts). The space id is
 * validated against `[a-z][a-z0-9_-]{0,63}` via
 * {@link assertValidSpaceId} for filesystem-safety reasons; the helper
 * accepts every space uniformly (including the app space, default
 * `'app'`).
 *
 * The migrations directory and space subdirectory are created if they
 * do not yet exist (`mkdir { recursive: true }`).
 *
 * Returns the snapshot directory and the head ref path when this call wrote them.
 */
export async function emitContractSpaceArtifacts(
  projectMigrationsDir: string,
  spaceId: string,
  inputs: ContractSpaceArtifactInputs,
): Promise<{ readonly writtenPaths: readonly string[] }> {
  assertValidSpaceId(spaceId);

  const dir = join(projectMigrationsDir, spaceId);
  const refsDir = spaceRefsDirectory(dir);
  await mkdir(refsDir, { recursive: true });

  const headPath = join(refsDir, 'head.json');
  const headOnDisk = await canonicalHeadOnDisk(headPath);

  const writtenPaths: string[] = [];
  const snapshot = await writeContractSnapshot(
    projectMigrationsDir,
    inputs.headRef.hash,
    { contractJson: inputs.contract, contractDts: inputs.contractDts },
    { whenPresent: 'replace' },
  );
  if (snapshot.written) writtenPaths.push(snapshot.dir);

  const sortedInvariants = [...inputs.headRef.invariants].sort();
  const headJson = canonicalizeJson(
    printRefDocument({ hash: inputs.headRef.hash, invariants: sortedInvariants }),
  );
  if (headOnDisk !== headJson) {
    await writeFile(headPath, `${headJson}\n`);
    writtenPaths.push(headPath);
  }
  return { writtenPaths };
}

/** The head ref on disk, printed as this release writes it; undefined when it is absent or corrupt. A format version this release cannot read is an error. */
async function canonicalHeadOnDisk(headPath: string): Promise<string | undefined> {
  let onDisk: unknown;
  try {
    onDisk = JSON.parse(await readFile(headPath, 'utf-8'));
  } catch {
    return undefined;
  }
  const content = parseRefDocument(onDisk, headPath);
  if (!content.ok) return undefined;
  return canonicalizeJson(
    printRefDocument({ ...content.value, invariants: [...content.value.invariants].sort() }),
  );
}
