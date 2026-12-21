import { mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import {
  type DeclaredDatabasePolicies,
  type DeclaredDatabasePoliciesIssue,
  parseDeclaredDatabasePolicies,
} from '@internal/framework-components/control';
import { notOk, ok, type Result } from '@internal/utils/result';
import { dirname, join, relative } from 'pathe';
import {
  errorInvalidRefFile,
  errorInvalidRefName,
  errorInvalidRefValue,
  MigrationToolsError,
} from './errors';
import { canonicalInvariants, parseRefDocument, printRefDocument } from './formats/ref/versions';

export interface RefEntry {
  readonly hash: string;
  readonly invariants: readonly string[];
  readonly policies?: DeclaredDatabasePolicies;
}

/** A ref with its name: what a `--to` naming a ref resolves to. */
export type NamedRef = { readonly name: string } & RefEntry;

export type Refs = Readonly<Record<string, RefEntry>>;

/**
 * The system head ref lives at `refs/head.json`. It is read (and its
 * corruption judged) through `readContractSpaceHeadRef`, not as a
 * user-authored ref, so {@link readRefsTolerant} excludes it.
 */
export const HEAD_REF_NAME = 'head';

/**
 * A single ref file that exists on disk but cannot be turned into a
 * {@link RefEntry} (unparseable JSON or schema-invalid content). The ref
 * is omitted from the result; the problem is surfaced for the integrity
 * layer to report as `refUnreadable` rather than aborting the load.
 */
export interface RefLoadProblem {
  readonly refName: string;
  /** The ref file that could not be read. */
  readonly path: string;
  readonly detail: string;
  /** The invalid keys of the ref's `policies`, when they are what is wrong. */
  readonly policyIssues?: readonly DeclaredDatabasePoliciesIssue[];
}

export interface TolerantRefsResult {
  readonly refs: Refs;
  readonly problems: readonly RefLoadProblem[];
}

const REF_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\/[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const REF_VALUE_PATTERN = /^(empty|[0-9a-f]{64})$/;

export function validateRefName(name: string): boolean {
  if (name.length === 0) return false;
  if (name.includes('..')) return false;
  if (name.includes('//')) return false;
  if (name.startsWith('.')) return false;
  return REF_NAME_PATTERN.test(name);
}

export function validateRefValue(value: string): boolean {
  return REF_VALUE_PATTERN.test(value);
}

function policiesIssueText({ path, problem }: DeclaredDatabasePoliciesIssue): string {
  return path === '' ? `policies ${problem}` : `policies.${path} ${problem}`;
}

interface RefEntryProblem {
  readonly detail: string;
  readonly policyIssues: readonly DeclaredDatabasePoliciesIssue[];
}

/**
 * The ref entry a ref file's parsed JSON holds, or why it holds none: each invalid field, by its path. Throws a format version error, naming `filePath`, for a file this release cannot read.
 */
function refEntryOf(parsed: unknown, filePath: string): Result<RefEntry, RefEntryProblem> {
  const content = parseRefDocument(parsed, filePath);
  if (!content.ok) return notOk({ detail: content.failure, policyIssues: [] });
  const { hash, invariants, policies } = content.value;
  if (!validateRefValue(hash)) {
    return notOk({
      detail: `hash must be a valid contract hash (got "${hash}")`,
      policyIssues: [],
    });
  }
  if (policies === undefined) return ok({ hash, invariants });
  const declared = parseDeclaredDatabasePolicies(policies);
  if (!declared.ok) {
    return notOk({
      detail: declared.failure.map(policiesIssueText).join('\n'),
      policyIssues: declared.failure,
    });
  }
  return ok({ hash, invariants, policies: declared.value });
}

function refFilePath(refsDir: string, name: string): string {
  return join(refsDir, `${name}.json`);
}

function refNameFromPath(refsDir: string, filePath: string): string {
  const rel = relative(refsDir, filePath);
  return rel.replace(/\.json$/, '');
}

export async function readRef(refsDir: string, name: string): Promise<RefEntry> {
  if (!validateRefName(name)) {
    throw errorInvalidRefName(name);
  }

  const filePath = refFilePath(refsDir, name);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf-8');
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'ENOENT') {
      throw new MigrationToolsError('MIGRATION.UNKNOWN_REF', `Unknown ref "${name}"`, {
        why: `No ref file found at "${filePath}".`,
        fix: `Create the ref with: {bin} migration ref set ${name} <hash>`,
        nextActions: [
          {
            kind: 'run-command',
            label: `Create the ref "${name}"`,
            command: `{bin} migration ref set ${name} <hash>`,
          },
        ],
        meta: { ref: { name }, filePath },
      });
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw errorInvalidRefFile(filePath, 'Failed to parse as JSON');
  }

  const result = refEntryOf(parsed, filePath);
  if (!result.ok) {
    throw errorInvalidRefFile(filePath, result.failure.detail, result.failure.policyIssues);
  }

  return result.value;
}

export async function readRefs(refsDir: string): Promise<Refs> {
  let entries: string[];
  try {
    entries = await readdir(refsDir, { recursive: true, encoding: 'utf-8' });
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'ENOENT') {
      return {};
    }
    throw error;
  }

  const jsonFiles = entries.filter(
    (entry) => entry.endsWith('.json') && !entry.endsWith('.contract.json'),
  );
  const refs: Record<string, RefEntry> = {};

  for (const jsonFile of jsonFiles) {
    const filePath = join(refsDir, jsonFile);
    const name = refNameFromPath(refsDir, filePath);

    let raw: string;
    try {
      raw = await readFile(filePath, 'utf-8');
    } catch (error) {
      // Tolerate the TOCTOU race between `readdir` and `readFile` (ENOENT) and
      // benign EISDIR if a directory happens to end in `.json`. Anything else
      // (EACCES, EIO, EMFILE, …) is a real failure and propagates so the CLI
      // surfaces it rather than silently dropping the ref.
      const code = error instanceof Error ? (error as { code?: string }).code : undefined;
      if (code === 'ENOENT' || code === 'EISDIR') {
        continue;
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw errorInvalidRefFile(filePath, 'Failed to parse as JSON');
    }

    const result = refEntryOf(parsed, filePath);
    if (!result.ok) {
      throw errorInvalidRefFile(filePath, result.failure.detail, result.failure.policyIssues);
    }

    refs[name] = result.value;
  }

  return refs;
}

/**
 * Read a space's user-authored refs without ever throwing on disk
 * content. A ref whose JSON is unparseable or whose shape fails
 * {@link refEntryOf} is omitted from `refs` and reported as a
 * {@link RefLoadProblem}; the remaining well-formed refs are still
 * returned. A missing `refs/` directory yields no refs and no problems.
 *
 * `refs/head.json` is deliberately skipped here: the system head ref is
 * read through `readContractSpaceHeadRef` (which validates head-ref
 * shape, distinct from the strict user-ref hash grammar), so it is judged
 * there and never doubles as a user ref. Genuine I/O faults (EACCES, EIO,
 * …) still propagate — only parse / schema problems are made tolerant.
 */
export async function readRefsTolerant(refsDir: string): Promise<TolerantRefsResult> {
  let entries: string[];
  try {
    entries = await readdir(refsDir, { recursive: true, encoding: 'utf-8' });
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'ENOENT') {
      return { refs: {}, problems: [] };
    }
    throw error;
  }

  const jsonFiles = entries.filter(
    (entry) =>
      entry.endsWith('.json') &&
      !entry.endsWith('.contract.json') &&
      entry !== `${HEAD_REF_NAME}.json`,
  );
  const refs: Record<string, RefEntry> = {};
  const problems: RefLoadProblem[] = [];

  for (const jsonFile of jsonFiles) {
    const filePath = join(refsDir, jsonFile);
    const name = refNameFromPath(refsDir, filePath);

    let raw: string;
    try {
      raw = await readFile(filePath, 'utf-8');
    } catch (error) {
      // Tolerate the TOCTOU race between `readdir` and `readFile` (ENOENT)
      // and benign EISDIR if a directory happens to end in `.json`.
      // Anything else (EACCES, EIO, …) is a real failure and propagates.
      const code = error instanceof Error ? (error as { code?: string }).code : undefined;
      if (code === 'ENOENT' || code === 'EISDIR') {
        continue;
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      problems.push({
        refName: name,
        path: filePath,
        detail: e instanceof Error ? e.message : String(e),
      });
      continue;
    }

    const result = refEntryOf(parsed, filePath);
    if (!result.ok) {
      problems.push({
        refName: name,
        path: filePath,
        detail: result.failure.detail,
        policyIssues: result.failure.policyIssues,
      });
      continue;
    }

    refs[name] = result.value;
  }

  return { refs, problems };
}

export async function writeRef(refsDir: string, name: string, entry: RefEntry): Promise<void> {
  if (!validateRefName(name)) {
    throw errorInvalidRefName(name);
  }
  if (!validateRefValue(entry.hash)) {
    throw errorInvalidRefValue(entry.hash);
  }

  const filePath = refFilePath(refsDir, name);
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });

  const tmpPath = join(dir, `.${name.split('/').pop()}.json.${Date.now()}.tmp`);
  await writeFile(tmpPath, `${JSON.stringify(printRefDocument(entry), null, 2)}\n`);
  await rename(tmpPath, filePath);
}

/**
 * Points ref `name` at `hash`, keeping everything else the ref declares. A ref that does not exist
 * yet is written with no invariants. Returns the entry as written.
 */
export async function advanceRef(refsDir: string, name: string, hash: string): Promise<RefEntry> {
  const existing = await readExistingRef(refsDir, name);
  const entry: RefEntry =
    existing === undefined
      ? { hash, invariants: [] }
      : { ...existing, hash, invariants: canonicalInvariants(existing.invariants) };
  await writeRef(refsDir, name, entry);
  return entry;
}

/** The ref named `name`, or undefined when no file exists for it. */
export async function readExistingRef(
  refsDir: string,
  name: string,
): Promise<RefEntry | undefined> {
  try {
    return await readRef(refsDir, name);
  } catch (error) {
    if (MigrationToolsError.is(error) && error.code === 'MIGRATION.UNKNOWN_REF') return undefined;
    throw error;
  }
}

export async function deleteRef(refsDir: string, name: string): Promise<void> {
  if (!validateRefName(name)) {
    throw errorInvalidRefName(name);
  }

  const filePath = refFilePath(refsDir, name);
  try {
    await unlink(filePath);
  } catch (error) {
    if (error instanceof Error && (error as { code?: string }).code === 'ENOENT') {
      throw new MigrationToolsError('MIGRATION.UNKNOWN_REF', `Unknown ref "${name}"`, {
        why: `No ref file found at "${filePath}".`,
        fix: 'Run `{bin} migration ref list` to see available refs.',
        nextActions: [
          {
            kind: 'run-command',
            label: 'List the available refs',
            command: '{bin} migration ref list',
          },
        ],
        meta: { ref: { name }, filePath },
      });
    }
    throw error;
  }

  // Clean empty parent directories up to refsDir. Stop walking on the expected
  // "directory has siblings" signal (ENOTEMPTY on Linux, EEXIST on some BSDs)
  // and on ENOENT (concurrent removal). Anything else (EACCES, EIO, …) is a
  // real failure and propagates.
  let dir = dirname(filePath);
  while (dir !== refsDir && dir.startsWith(refsDir)) {
    try {
      await rmdir(dir);
      dir = dirname(dir);
    } catch (error) {
      const code = error instanceof Error ? (error as { code?: string }).code : undefined;
      if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOENT') {
        break;
      }
      throw error;
    }
  }
}

/**
 * Index user-authored refs by the contract hash each ref points at.
 * Each bucket is sorted lex-asc for deterministic output.
 */
export function refsByContractHash(refs: Refs): ReadonlyMap<string, readonly string[]> {
  const byHash = new Map<string, string[]>();
  for (const [name, entry] of Object.entries(refs)) {
    const bucket = byHash.get(entry.hash);
    if (bucket) bucket.push(name);
    else byHash.set(entry.hash, [name]);
  }
  for (const bucket of byHash.values()) {
    bucket.sort();
  }
  return byHash;
}

/**
 * Read `migrations/<space>/refs/*.json` and index by destination hash.
 * Returns an empty map when the refs directory does not exist.
 */
export async function resolveRefsByContractHash(
  refsDir: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  return refsByContractHash(await readRefs(refsDir));
}

export function resolveRef(refs: Refs, name: string): RefEntry {
  if (!validateRefName(name)) {
    throw errorInvalidRefName(name);
  }

  // Object.hasOwn gate: plain-object `refs` would otherwise let
  // `refs['constructor']` return Object.prototype.constructor and bypass the
  // UNKNOWN_REF throw. validateRefName accepts `"constructor"` as a name shape.
  if (!Object.hasOwn(refs, name)) {
    throw new MigrationToolsError('MIGRATION.UNKNOWN_REF', `Unknown ref "${name}"`, {
      why: `No ref named "${name}" exists.`,
      fix: `Available refs: ${Object.keys(refs).join(', ') || '(none)'}. Create a ref with: {bin} migration ref set ${name} <hash>`,
      nextActions: [
        {
          kind: 'run-command',
          label: `Create the ref "${name}"`,
          command: `{bin} migration ref set ${name} <hash>`,
          reason: `Available refs: ${Object.keys(refs).join(', ') || '(none)'}.`,
        },
      ],
      meta: { ref: { name }, availableRefs: Object.keys(refs) },
    });
  }

  // biome-ignore lint/style/noNonNullAssertion: Object.hasOwn gate above guarantees this is defined
  return refs[name]!;
}
