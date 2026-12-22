import { ifDefined } from '@internal/utils/defined';
import type { Result } from '@internal/utils/result';
import { notOk, ok } from '@internal/utils/result';
import { EMPTY_CONTRACT_HASH } from '../constants';
import type { MigrationEdge } from '../graph';
import { validateRefName } from '../refs';
import { looksLikePath, migrationDirAtPath } from './migration-dir-path';
import type {
  ContractRef,
  ContractRefProvenance,
  RefResolutionContext,
  RefResolutionError,
  RefResolutionNotFound,
} from './types';
import { findEdgeByDirName, isFullHash, isHexPrefix } from './types';

export const WORKING_CONTRACT_REF = '@contract';
export const LIVE_SIGNATURE_REF = '@db';
export const EMPTY_CONTRACT_REF = '@empty';

/** The reserved references, in a fixed order: `@contract`, `@db`, `@empty`. */
export const RESERVED_CONTRACT_REFS: readonly string[] = [
  WORKING_CONTRACT_REF,
  LIVE_SIGNATURE_REF,
  EMPTY_CONTRACT_REF,
];

/** True for a reserved reference, which resolves from contract.json, the database, or the empty contract rather than from a contract recorded in the migrations directory. */
export function isReservedContractRef(input: string): boolean {
  return RESERVED_CONTRACT_REFS.includes(input);
}

/** True for `@db`, the only reserved reference that needs a database read to resolve. */
export function isLiveSignatureRef(input: string | undefined): boolean {
  return input === LIVE_SIGNATURE_REF;
}

type MigrationLookup =
  | { readonly edge: MigrationEdge }
  | { readonly edge: undefined; readonly pathReason?: string };

const DIRECTORY_SHORTHANDS = ['.', '..'];

function findMigrationEdge(dirNameOrPath: string, ctx: RefResolutionContext): MigrationLookup {
  if (!looksLikePath(dirNameOrPath) && !DIRECTORY_SHORTHANDS.includes(dirNameOrPath)) {
    return { edge: findEdgeByDirName(ctx.graph, dirNameOrPath) };
  }
  const resolution = ctx.migrationDirResolution;
  if (resolution === undefined) {
    return {
      edge: undefined,
      pathReason: `"${dirNameOrPath}" looks like a path, and this argument cannot resolve a path to a migration directory.`,
    };
  }
  const atPath = migrationDirAtPath(dirNameOrPath, resolution);
  if (atPath.kind === 'outside') {
    return {
      edge: undefined,
      pathReason: `"${dirNameOrPath}" resolves to ${atPath.resolvedPath}, which is not directly inside ${resolution.spaceMigrationsDir}, the directory a path must name a migration directory in.`,
    };
  }
  const edge = findEdgeByDirName(ctx.graph, atPath.dirName);
  return edge !== undefined
    ? { edge }
    : {
        edge: undefined,
        pathReason: `"${dirNameOrPath}" resolves to ${atPath.resolvedPath}, and no migration in ${resolution.spaceMigrationsDir} has the directory name "${atPath.dirName}".`,
      };
}

function notFound(input: string, lookup: MigrationLookup): RefResolutionNotFound {
  return {
    kind: 'not-found',
    input,
    grammar: 'contract',
    ...ifDefined('reason', lookup.edge === undefined ? lookup.pathReason : undefined),
  };
}

/**
 * Resolve a user-supplied string to a contract hash using the unified
 * contract-reference grammar.
 *
 * Accepted forms:
 * - `@contract` — the on-disk working contract hash (offline; requires
 *   `ctx.contractHash` to be set)
 * - `@db` — the live database signature. Callers that accept `@db` test
 *   `isLiveSignatureRef(input)` before parsing and resolve it from the signature;
 *   the `reserved-db` result carries a placeholder hash that must not be used
 * - `@empty` — the empty contract (offline; resolves to
 *   `EMPTY_CONTRACT_HASH`, the origin with no prior storage state)
 * - Full storage hash (64 hex chars or `empty`)
 * - Hex prefix (6+ hex chars, must uniquely identify one contract)
 * - Ref name (looked up in the refs index)
 * - Migration directory name (resolves to the migration's `to`-contract)
 * - `<dir>^` (resolves to the migration's `from`-contract)
 *
 * Where a directory name is accepted, so is a path to that directory, resolved
 * against `ctx.migrationDirResolution`; a path to anywhere else names no migration.
 */
export function parseContractRef(
  input: string,
  ctx: RefResolutionContext,
): Result<ContractRef, RefResolutionError> {
  if (!input) {
    return notOk({ kind: 'invalid-format', input, reason: 'Reference cannot be empty' });
  }

  if (input === WORKING_CONTRACT_REF) {
    if (ctx.contractHash === undefined) {
      return notOk({
        kind: 'not-found',
        input,
        grammar: 'contract',
      });
    }
    return ok({ hash: ctx.contractHash, provenance: { kind: 'reserved-contract' } });
  }

  if (input === LIVE_SIGNATURE_REF) {
    return ok({ hash: '', provenance: { kind: 'reserved-db' } });
  }

  if (input === EMPTY_CONTRACT_REF) {
    return ok({ hash: EMPTY_CONTRACT_HASH, provenance: { kind: 'reserved-empty' } });
  }

  if (isFullHash(input)) {
    if (ctx.graph.nodes.has(input)) {
      return ok({ hash: input, provenance: { kind: 'hash', input } });
    }
    return notOk({ kind: 'not-found', input, grammar: 'contract' });
  }

  if (input.endsWith('^')) {
    const dirName = input.slice(0, -1);
    if (!dirName) {
      return notOk({ kind: 'invalid-format', input, reason: 'Missing directory name before ^' });
    }
    const lookup = findMigrationEdge(dirName, ctx);
    if (lookup.edge) {
      return ok({
        hash: lookup.edge.from,
        provenance: { kind: 'migration-from', dirName: lookup.edge.dirName },
      });
    }
    return notOk(notFound(input, lookup));
  }

  type Candidate = { hash: string; provenance: ContractRefProvenance; label: string };
  const candidates: Candidate[] = [];

  if (validateRefName(input) && Object.hasOwn(ctx.refs, input)) {
    const ref = ctx.refs[input];
    if (ref) {
      candidates.push({
        hash: ref.hash,
        provenance: { kind: 'ref', refName: input },
        label: `ref "${input}"`,
      });
    }
  }

  const lookup = findMigrationEdge(input, ctx);
  const { edge } = lookup;
  if (edge) {
    candidates.push({
      hash: edge.to,
      provenance: { kind: 'migration-to', dirName: edge.dirName },
      label: `migration directory "${input}"`,
    });
  }

  if (isHexPrefix(input)) {
    const matches = [...ctx.graph.nodes].filter((n) => n.startsWith(input));
    const [firstMatch] = matches;
    if (matches.length === 1 && firstMatch !== undefined) {
      candidates.push({
        hash: firstMatch,
        provenance: { kind: 'hash', input },
        label: `hash prefix "${input}"`,
      });
    } else if (matches.length > 1) {
      return notOk({ kind: 'ambiguous', input, candidates: matches, grammar: 'contract' });
    }
  }

  const [firstCandidate] = candidates;
  if (candidates.length === 1 && firstCandidate !== undefined) {
    return ok({ hash: firstCandidate.hash, provenance: firstCandidate.provenance });
  }

  if (candidates.length > 1) {
    return notOk({
      kind: 'ambiguous',
      input,
      candidates: candidates.map((c) => c.label),
      grammar: 'contract',
    });
  }

  const notFoundAsPath = notFound(input, lookup);
  return notOk(
    validateRefName(input) && notFoundAsPath.reason !== undefined
      ? { ...notFoundAsPath, reason: `No ref is named "${input}". ${notFoundAsPath.reason}` }
      : notFoundAsPath,
  );
}
