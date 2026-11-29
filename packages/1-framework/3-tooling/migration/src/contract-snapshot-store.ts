import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { NormalizeStorage } from '@internal/contract/hashing';
import { convertContractDocument } from '@internal/contract/internal/format-version';
import { CONTRACT_SNAPSHOTS_DIRNAME, storageHashHex } from '@internal/framework-components/control';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { blindCast } from '@internal/utils/casts';
import { InternalError } from '@internal/utils/internal-error';
import { join, relative } from 'pathe';
import {
  errorContractSnapshotContentMismatch,
  errorContractSnapshotHashMismatch,
  errorContractSnapshotMissing,
  errorContractSnapshotReplaceFailed,
  errorInvalidJson,
  MigrationToolsError,
} from './errors';
import { recomputePublishedStorageHash } from './hash';

const CONTRACT_JSON_FILE = 'contract.json';
const CONTRACT_DTS_FILE = 'contract.d.ts';

function hasErrnoCode(error: unknown, code: string): boolean {
  return (
    error instanceof Error &&
    blindCast<
      { code?: string },
      'Node fs errors carry an errno string `code` absent from the Error type'
    >(error).code === code
  );
}

async function directoryExists(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) return false;
    throw error;
  }
}

export function contractSnapshotDir(migrationsDir: string, storageHash: string): string {
  return join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME, storageHashHex(storageHash));
}

/** Whether the store holds a snapshot for `storageHash`, so `writeContractSnapshot` would write nothing. */
export function hasContractSnapshot(migrationsDir: string, storageHash: string): Promise<boolean> {
  return directoryExists(contractSnapshotDir(migrationsDir, storageHash));
}

/**
 * Recompute-and-compare integrity check for loaded contract snapshots, mirroring `verifyMigrationHash` for migration packages and `assertDescriptorSelfConsistency` for extension descriptors: the store is content-addressed, so the JSON read back for a hash must reproduce that hash. Every assertion recomputes; nothing is cached, so mutated or re-read content is always re-verified, and the aggregate's result memo already makes each file read hashed once in practice.
 *
 * A release that changes a family's `normalizeStorage` or the hash rules must migrate existing snapshot stores (as the `contract-hash-inputs` upgrade step does), or every existing snapshot reads as tampered.
 */
export interface SnapshotContentVerifier {
  /**
   * Throws `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH` when
   * `contractJson`'s content does not recompute to `storageHash` — the hash
   * the snapshot at `jsonPath` was addressed by.
   */
  assertSnapshotContentMatches(contractJson: unknown, storageHash: string, jsonPath: string): void;
}

export function createSnapshotContentVerifier(
  normalizeStorage: NormalizeStorage,
): SnapshotContentVerifier {
  return {
    assertSnapshotContentMatches(contractJson, storageHash, jsonPath) {
      const record = blindCast<
        { storage?: unknown },
        'contractJson is unknown JSON; only the storage the hash covers is read here'
      >(contractJson ?? {});
      const computedHash = recomputePublishedStorageHash({
        storage: record.storage,
        normalizeStorage,
      });
      if (computedHash !== storageHash) {
        throw errorContractSnapshotContentMismatch({ storageHash, computedHash, jsonPath });
      }
    },
  };
}

export interface ContractSnapshotInput {
  readonly contractJson: unknown;
  readonly contractDts: string;
}

/**
 * `text` on one line ending in a newline: leading `//` comment lines become one block comment, and every other line
 * break with the indentation that follows it becomes one space. Throws `InternalError` for text it cannot join
 * without changing its meaning.
 */
export function singleLineDeclarations(text: string): string {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const firstCodeLine = lines.findIndex((line) => line !== '' && !line.startsWith('//'));
  const headerLength = firstCodeLine === -1 ? lines.length : firstCodeLine;
  const headerLines = lines.slice(0, headerLength).filter((line) => line !== '');
  const codeLines = lines.slice(headerLength).filter((line) => line !== '');

  const directive = headerLines.find((line) => line.startsWith('///'));
  if (directive !== undefined) {
    throw new InternalError(
      `Cannot join declarations onto one line: the triple-slash directive "${directive}" would become a comment`,
    );
  }
  const closingHeaderLine = headerLines.find((line) => line.includes('*/'));
  if (closingHeaderLine !== undefined) {
    throw new InternalError(
      `Cannot join declarations onto one line: the header line "${closingHeaderLine}" contains "*/"`,
    );
  }
  const lineComment = lineWithLineComment(codeLines);
  if (lineComment !== undefined) {
    throw new InternalError(
      `Cannot join declarations onto one line: the line comment in "${lineComment}" after the header would hide the code after it`,
    );
  }

  const header = headerLines
    .map((line) => line.slice('//'.length).trim())
    .filter((line) => line !== '');
  const parts = header.length > 0 ? [`/* ${header.join(' ')} */`, ...codeLines] : codeLines;
  return `${parts.join(' ')}\n`;
}

function lineWithLineComment(lines: readonly string[]): string | undefined {
  let inBlockComment = false;
  let quote: string | undefined;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const pair = line.slice(i, i + 2);
      if (inBlockComment) {
        if (pair === '*/') {
          inBlockComment = false;
          i++;
        }
      } else if (quote !== undefined) {
        if (line[i] === '\\') i++;
        else if (line[i] === quote) quote = undefined;
      } else if (pair === '/*') {
        inBlockComment = true;
        i++;
      } else if (pair === '//') {
        return line;
      } else if (line[i] === "'" || line[i] === '"' || line[i] === '`') {
        quote = line[i];
      }
    }
  }
  return undefined;
}

/** The bytes the store writes for `input`: `contract.json` and `contract.d.ts`. */
export function contractSnapshotFiles(input: ContractSnapshotInput): {
  readonly contractJson: string;
  readonly contractDts: string;
} {
  return {
    contractJson: `${canonicalizeJson(input.contractJson)}\n`,
    contractDts: singleLineDeclarations(input.contractDts),
  };
}

/**
 * Writes the snapshot of a contract under its storage hash. The hash identifies only the contract's `storage`, so a snapshot already in the store may hold other sections (target, capabilities, profile hash) that differ from `input`. By default such a snapshot is kept; with `whenPresent: 'replace'` it is replaced when its `contract.json` differs from the one `input` gives, for a snapshot whose current content the caller owns, such as an extension's head contract.
 */
export async function writeContractSnapshot(
  migrationsDir: string,
  storageHash: string,
  input: ContractSnapshotInput,
  options: { readonly whenPresent?: 'keep' | 'replace' } = {},
): Promise<{ readonly written: boolean; readonly dir: string }> {
  const dir = contractSnapshotDir(migrationsDir, storageHash);
  const contractJson = convertContractDocument(input.contractJson);

  // contractJson is unknown JSON; only storage.storageHash is read, to check
  // it against the hash the snapshot is being written under.
  const contractStorage = blindCast<
    { storage?: { storageHash?: unknown } },
    'contractJson is unknown JSON; only the storage.storageHash field is read here'
  >(contractJson);
  const actualStorageHash = contractStorage.storage?.storageHash;
  if (actualStorageHash !== storageHash) {
    throw errorContractSnapshotHashMismatch(
      storageHash,
      typeof actualStorageHash === 'string' ? actualStorageHash : String(actualStorageHash),
      dir,
    );
  }

  const files = contractSnapshotFiles({ ...input, contractJson });
  if (await hasContractSnapshot(migrationsDir, storageHash)) {
    if (options.whenPresent !== 'replace' || (await holdsContract(dir, files.contractJson))) {
      return { written: false, dir };
    }
    await replaceSnapshotDirectory(migrationsDir, storageHash, files);
    return { written: true, dir };
  }

  const tmpDir = temporarySnapshotDir(migrationsDir, storageHash, 'tmp');
  await mkdir(tmpDir, { recursive: true });

  try {
    await writeFile(join(tmpDir, CONTRACT_JSON_FILE), files.contractJson);
    await writeFile(join(tmpDir, CONTRACT_DTS_FILE), files.contractDts);
    await rename(tmpDir, dir);
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true });
    if (hasErrnoCode(error, 'EEXIST') || hasErrnoCode(error, 'ENOTEMPTY')) {
      return { written: false, dir };
    }
    throw error;
  }

  return { written: true, dir };
}

function temporarySnapshotDir(migrationsDir: string, storageHash: string, kind: string): string {
  return join(
    migrationsDir,
    CONTRACT_SNAPSHOTS_DIRNAME,
    `.${kind}-${storageHashHex(storageHash)}-${Date.now()}-${randomBytes(4).toString('hex')}`,
  );
}

/** Whether the snapshot in `dir` holds `contractJson`. Its `contract.d.ts` is rendered from that JSON, so it is not compared. */
async function holdsContract(dir: string, contractJson: string): Promise<boolean> {
  const onDisk = await readFile(join(dir, CONTRACT_JSON_FILE), 'utf-8').catch(() => undefined);
  return onDisk === contractJson;
}

/**
 * Writes the new files beside the old snapshot, then moves the old snapshot aside and the new one into place. A reader never sees a partly written snapshot, but between the two renames there is a short moment when no snapshot is present under the hash, and a reader then reports it missing.
 *
 * If another writer puts a snapshot under the hash in that moment, its snapshot is kept, as a first write keeps one that lands first. If the new snapshot cannot be moved into place, the old one is moved back; if that fails too, the error names where the old snapshot is. Removing the old snapshot once the new one is in place is best effort.
 */
async function replaceSnapshotDirectory(
  migrationsDir: string,
  storageHash: string,
  files: ReturnType<typeof contractSnapshotFiles>,
): Promise<void> {
  const dir = contractSnapshotDir(migrationsDir, storageHash);
  const tmpDir = temporarySnapshotDir(migrationsDir, storageHash, 'tmp');
  const oldDir = temporarySnapshotDir(migrationsDir, storageHash, 'old');
  await mkdir(tmpDir, { recursive: true });
  try {
    await writeFile(join(tmpDir, CONTRACT_JSON_FILE), files.contractJson);
    await writeFile(join(tmpDir, CONTRACT_DTS_FILE), files.contractDts);
    await rename(dir, oldDir);
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true });
    throw error;
  }
  try {
    await rename(tmpDir, dir);
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true });
    if (hasErrnoCode(error, 'EEXIST') || hasErrnoCode(error, 'ENOTEMPTY')) {
      await rm(oldDir, { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    try {
      await rename(oldDir, dir);
    } catch {
      throw errorContractSnapshotReplaceFailed({
        storageHash,
        dir,
        previousDir: oldDir,
        cause: error,
      });
    }
    throw error;
  }
  await rm(oldDir, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * The snapshot's format version is read first: a version this release cannot
 * read throws a format version error naming the file.
 *
 * When `verifyContent` is supplied, the parsed snapshot's content is checked
 * against the hash it was addressed by before being returned — the store is
 * content-addressed, and a snapshot edited in place under an unchanged hash
 * would otherwise flow into planning as if it were the recorded contract.
 */
export async function readContractSnapshotJson(
  migrationsDir: string,
  storageHash: string,
  verifyContent?: SnapshotContentVerifier,
): Promise<unknown> {
  const jsonPath = join(contractSnapshotDir(migrationsDir, storageHash), CONTRACT_JSON_FILE);

  let raw: string;
  try {
    raw = await readFile(jsonPath, 'utf-8');
  } catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) {
      throw errorContractSnapshotMissing(storageHash, jsonPath);
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw errorInvalidJson(jsonPath, e instanceof Error ? e.message : String(e));
  }
  const contractJson = convertContractDocument(parsed, { path: jsonPath, snapshot: true });
  verifyContent?.assertSnapshotContentMatches(contractJson, storageHash, jsonPath);
  return contractJson;
}

/**
 * Tolerant read: a missing store entry (ENOENT), an unparseable
 * `contract.json`, the JSON literal `null`, or a `storageHash` that isn't a
 * well-formed 64-hex value all resolve to `undefined` rather than
 * throwing — parity with the catch-all tolerance of the pre-store
 * `readEndContractJson` (`io.ts`), which never validated the hash it was
 * keyed by either. Any other fs error (e.g. `EACCES` on a present-but-
 * unreadable file) propagates rather than silently loading a contract-less
 * package. When `verifyContent` is supplied, an entry whose content does not
 * recompute to its address also resolves to `undefined` — tampered content
 * must not flow onward, and the strict store reads report the same file
 * loudly as `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`. A format version
 * this release cannot read is never treated as absent: it throws.
 */
export async function readContractSnapshotJsonTolerant(
  migrationsDir: string,
  storageHash: string,
  verifyContent?: SnapshotContentVerifier,
): Promise<unknown | undefined> {
  let jsonPath: string;
  try {
    jsonPath = join(contractSnapshotDir(migrationsDir, storageHash), CONTRACT_JSON_FILE);
  } catch {
    return undefined;
  }

  let raw: string;
  try {
    raw = await readFile(jsonPath, 'utf-8');
  } catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (parsed === null) {
    return undefined;
  }
  const contractJson = convertContractDocument(parsed, { path: jsonPath, snapshot: true });
  try {
    verifyContent?.assertSnapshotContentMatches(contractJson, storageHash, jsonPath);
  } catch (error) {
    if (
      MigrationToolsError.is(error) &&
      error.code === 'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH'
    ) {
      return undefined;
    }
    throw error;
  }
  return contractJson;
}

export function snapshotsImportPathFrom(packageDir: string, migrationsDir: string): string {
  const storeDir = join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME);
  return relative(packageDir, storeDir).split('\\').join('/');
}
