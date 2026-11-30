#!/usr/bin/env node
/**
 * Renames what Prisma called the contract "marker" to its new name, the contract signature, in a project's code, scripts and CI files.
 *
 * Usage: node contract-signature-names.ts [project-root]
 *
 * The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot other than the CI folders `.github`, `.circleci`, `.gitlab` and `.buildkite`, and changes:
 *
 * - the flag `--marker-only` of `db verify` to `--signature-only`, on a line that also says `verify`, in code, `package.json`, shell scripts, CI files and Markdown;
 * - each of the nine renamed error codes, wherever it is written, and the published path `@prisma/orm-target-mysql/target/marker-lock`;
 * - the values `'orphanMarker'` and `'markerChanged'`, which only Prisma's errors carry;
 * - in a code file that imports from an `@prisma/orm-*` package, each renamed name that package published;
 * - in a file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, the fields it reads from that output, `marker` and `markerHash`, read as properties or written as keys of an expected object, and the mode `'marker-only'`.
 *
 * It prints each file it changed, and a second run changes nothing.
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Each renamed error code. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED` are gone, with no replacement. */
export const CODES: Readonly<Record<string, string>> = {
  'CONTRACT.MARKER_MISMATCH': 'CONTRACT.SIGNATURE_MISMATCH',
  'CONTRACT.MARKER_MISSING': 'CONTRACT.SIGNATURE_MISSING',
  'CONTRACT.MARKER_READ_FAILED': 'CONTRACT.SIGNATURE_READ_FAILED',
  'CONTRACT.MARKER_ROW_CORRUPT': 'CONTRACT.SIGNATURE_ROW_CORRUPT',
  'MIGRATION.MARKER_CAS_FAILURE': 'MIGRATION.SIGNATURE_CAS_FAILURE',
  'MIGRATION.MARKER_LOCK_TIMEOUT': 'MIGRATION.SIGNATURE_LOCK_TIMEOUT',
  'MIGRATION.MARKER_MISMATCH': 'MIGRATION.SIGNATURE_MISMATCH',
  'MIGRATION.MARKER_NOT_IN_HISTORY': 'MIGRATION.SIGNATURE_NOT_IN_HISTORY',
  'MIGRATION.MARKER_ORIGIN_MISMATCH': 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
};

/** Values only Prisma's errors carry, renamed wherever they are written. */
export const VALUES: Readonly<Record<string, string>> = {
  orphanMarker: 'orphanSignature',
  markerChanged: 'signatureChanged',
};

/** Each published path that was renamed. */
export const PATHS: Readonly<Record<string, string>> = {
  '@prisma/orm-target-mysql/target/marker-lock': '@prisma/orm-target-mysql/target/signature-lock',
};

/** Each name an `@prisma/orm-*` package published that was renamed. */
export const NAMES: Readonly<Record<string, string>> = {
  acquireMarkerLock: 'acquireSignatureLock',
  bootstrapSignMarkerQueries: 'bootstrapSignQueries',
  buildSignMarkerBootstrapQueries: 'buildSignBootstrapQueries',
  ContractMarkerRecord: 'ContractSignatureRecord',
  ContractMarkerRecordLike: 'ContractSignatureRecordLike',
  ContractMarkerRow: 'ContractSignatureRow',
  contractHashAtMarker: 'contractHashAtSignature',
  currentMarker: 'currentSignature',
  currentMarkerHash: 'currentSignatureHash',
  currentMarkerInvariants: 'currentSignatureInvariants',
  currentMarkerStorageHash: 'currentSignatureStorageHash',
  databaseMarkerHashBySpace: 'databaseSignatureHashBySpace',
  errorMarkerMissing: 'errorSignatureMissing',
  errorMarkerReadFailed: 'errorSignatureReadFailed',
  errorMarkerRowCorrupt: 'errorSignatureRowCorrupt',
  holdMarkerLock: 'holdSignatureLock',
  initMarker: 'initSignature',
  insertMarker: 'insertSignature',
  lockMarker: 'lockSignature',
  MARKER_LOCK_TIMEOUT_SECONDS: 'SIGNATURE_LOCK_TIMEOUT_SECONDS',
  MarkerCheckResult: 'SignatureCheckResult',
  MarkerCheckSection: 'SignatureCheckSection',
  MarkerDestination: 'SignatureDestination',
  MarkerHashes: 'SignatureHashes',
  MarkerInsert: 'SignatureInsert',
  MarkerOperations: 'SignatureOperations',
  MarkerReader: 'SignatureReader',
  MarkerReadResult: 'SignatureReadResult',
  MarkerSwapFailure: 'SignatureSwapFailure',
  markerChanged: 'signatureChanged',
  markerCheck: 'signatureCheck',
  markerDrift: 'signatureDrift',
  markerHash: 'signatureHash',
  markerInvariants: 'signatureInvariants',
  markerLocation: 'signatureLocation',
  markerOps: 'signatureOps',
  markerReader: 'signatureReader',
  markerRowsBySpace: 'signatureRowsBySpace',
  markersBySpaceId: 'signaturesBySpaceId',
  markerSwapFailure: 'signatureSwapFailure',
  orphanMarker: 'orphanSignature',
  orphanMarkers: 'orphanSignatures',
  parseContractMarkerRow: 'parseContractSignatureRow',
  parseMarkerRowSafely: 'parseSignatureRowSafely',
  readAllMarkers: 'readAllSignatures',
  readMarker: 'readSignature',
  readMarkerDiscriminated: 'readSignatureDiscriminated',
  releaseMarkerLock: 'releaseSignatureLock',
  rethrowMarkerReadError: 'rethrowSignatureReadError',
  sameMarkerHashes: 'sameSignatureHashes',
  skipMarker: 'skipSignature',
  SpaceMarkerConflict: 'SpaceSignatureConflict',
  SpaceMarkerHashConflict: 'SpaceSignatureHashConflict',
  SpaceMarkerRecord: 'SpaceSignatureRecord',
  SpaceSignature: 'SpaceSignOutcome',
  updateMarker: 'updateSignature',
  // The client option verifyMarker: its new name is not settled yet. Add it here as `verifyMarker: '<new name>',`.
  VERIFY_CODE_MARKER_MISSING: 'VERIFY_CODE_SIGNATURE_MISSING',
  withMarkerLock: 'withSignatureLock',
  withMarkerReadErrorHandling: 'withSignatureReadErrorHandling',
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (names: readonly string[]): RegExp =>
  new RegExp(`(?<![\\w$])(?:${names.map(escapeRegExp).join('|')})(?![\\w$])`, 'g');

const CODE = new RegExp(
  `(?<![\\w.])(?:${Object.keys(CODES).map(escapeRegExp).join('|')})(?![\\w])`,
  'g',
);
const VALUE = word(Object.keys(VALUES));
const NAME = word(Object.keys(NAMES).sort((a, b) => b.length - a.length));
const PATH = new RegExp(`${Object.keys(PATHS).map(escapeRegExp).join('|')}(?![\\w/-])`, 'g');

const IMPORTS_PRISMA = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"`]@prisma\/orm-[a-z-]+/;
const RUNS_JSON =
  /(?:\bdb\s+(?:verify|init|update|migrate)\b|['"`]db['"`]\s*,\s*['"`](?:verify|init|update|migrate)['"`])[\s\S]*--json|--json[\s\S]*(?:\bdb\s+(?:verify|init|update|migrate)\b|['"`]db['"`]\s*,\s*['"`](?:verify|init|update|migrate)['"`])/;

function flag(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      /\bverify\b/.test(line) ? line.replace(/--marker-only(?![\w-])/g, '--signature-only') : line,
    )
    .join('\n');
}

function jsonFields(text: string): string {
  return text
    .replace(
      /(\??\.)marker(Hash)?(?![\w$])/g,
      (_, access: string, hash = '') => `${access}signature${hash}`,
    )
    .replace(
      /(['"])marker(Hash)?\1/g,
      (_, quote: string, hash = '') => `${quote}signature${hash}${quote}`,
    )
    .replace(/(?<![\w$.])marker(Hash)?(?=\s*\??:)/g, (_, hash = '') => `signature${hash}`)
    .replace(/(['"])marker-only\1/g, (_, quote: string) => `${quote}signature-only${quote}`);
}

export function rewriteCode(source: string): string {
  let text = flag(source)
    .replace(CODE, (code) => CODES[code] ?? code)
    .replace(PATH, (path) => PATHS[path] ?? path)
    .replace(VALUE, (value) => VALUES[value] ?? value);
  if (IMPORTS_PRISMA.test(text)) text = text.replace(NAME, (name) => NAMES[name] ?? name);
  if (RUNS_JSON.test(text)) text = jsonFields(text);
  return text;
}

/** Scripts and CI files: the flag, the codes, and on a line that runs a command with `--json`, the fields a `jq` filter reads. */
export function rewriteScript(source: string): string {
  return flag(source)
    .replace(CODE, (code) => CODES[code] ?? code)
    .split('\n')
    .map((line) =>
      /--json/.test(line) && /\bdb\s+(?:verify|init|update|migrate)\b/.test(line)
        ? line.replace(/\.marker(Hash)?(?![\w$])/g, (_, hash = '') => `.signature${hash}`)
        : line,
    )
    .join('\n');
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const CI_DIRECTORIES = new Set(['.github', '.circleci', '.gitlab', '.buildkite']);
const CODE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;
const SCRIPT_FILE =
  /(^package\.json$|^Makefile$|^Dockerfile$|^justfile$|\.(sh|bash|zsh|ya?ml|toml|md|mdx)$)/;

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      if (entry.name.startsWith('.') && !CI_DIRECTORIES.has(entry.name)) continue;
      yield* files(join(dir, entry.name));
    } else if (entry.isFile() && (CODE_FILE.test(entry.name) || SCRIPT_FILE.test(entry.name))) {
      yield join(dir, entry.name);
    }
  }
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd());
  for (const file of files(root)) {
    const source = readFileSync(file, 'utf8');
    const rewritten = CODE_FILE.test(file) ? rewriteCode(source) : rewriteScript(source);
    if (rewritten === source) continue;
    writeFileSync(file, rewritten);
    console.log(relative(root, file));
  }
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
