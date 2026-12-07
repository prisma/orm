import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import type { DiffableNode, SchemaDiffIssue } from './schema-diff';

/** A version as the database reports it (`15.4`) or as its target's table names it (`17`). Opaque to the framework, which only prints it. */
export type DatabaseVersion = string | number;

/** A capability, as `namespace.flag`, and the first version of the target's table that provides it. */
export interface CapabilityFirstAvailable {
  readonly capability: string;
  readonly firstVersion: DatabaseVersion;
}

/**
 * One way a database does not provide what a contract requires:
 * - `missing-capabilities`: the database's version lacks capabilities a later version provides.
 * - `unrecognized-capabilities`: no version of the database the target knows provides these capabilities.
 * - `older-than-supported`: the database is older than the oldest version the target supports.
 * - `version-not-read`: the database's version could not be read; `versionQuery` is the statement that reports it.
 */
export type DatabaseCapabilitiesNotProvidedFinding = NonExhaustive<
  | {
      readonly kind: 'missing-capabilities';
      readonly databaseVersion: DatabaseVersion;
      readonly capabilities: readonly CapabilityFirstAvailable[];
    }
  | { readonly kind: 'unrecognized-capabilities'; readonly capabilities: readonly string[] }
  | {
      readonly kind: 'older-than-supported';
      readonly databaseVersion: DatabaseVersion;
      readonly oldestSupported: DatabaseVersion;
    }
  | { readonly kind: 'version-not-read'; readonly versionQuery: string },
  'kind'
>;

/** A database that does not provide what a contract requires of it, by its name as the target writes it (`PostgreSQL`). Whoever creates the failure renders it with {@link databaseCapabilitiesNotProvidedText}; the CLI prints that text and offers no change to the database's schema for it. */
export interface DatabaseCapabilitiesNotProvided {
  readonly database: string;
  readonly findings: readonly [
    DatabaseCapabilitiesNotProvidedFinding,
    ...DatabaseCapabilitiesNotProvidedFinding[],
  ];
}

function missingByFirstVersion(capabilities: readonly CapabilityFirstAvailable[]) {
  const groups: { firstVersion: DatabaseVersion; capabilities: string[] }[] = [];
  for (const { capability, firstVersion } of capabilities) {
    const group = groups.find((existing) => existing.firstVersion === firstVersion);
    if (group === undefined) groups.push({ firstVersion, capabilities: [capability] });
    else group.capabilities.push(capability);
  }
  return groups;
}

function listed(items: readonly string[]): string {
  return items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function findingText(database: string, finding: DatabaseCapabilitiesNotProvidedFinding): string {
  switch (finding.kind) {
    case 'missing-capabilities': {
      const versions = listed(
        missingByFirstVersion(finding.capabilities).map(
          (group) => `${database} ${group.firstVersion} (${group.capabilities.join(', ')})`,
        ),
      );
      return `Your contract requires database capabilities first available in ${versions}, but this database runs ${database} ${finding.databaseVersion}. Either upgrade the database, or remove them from your contract's required capabilities.`;
    }
    case 'unrecognized-capabilities':
      return `Your contract requires unrecognized database capabilities (${finding.capabilities.join(', ')}). They are not provided by any known ${database} version. Remove them from your contract's required capabilities.`;
    case 'older-than-supported':
      return `This release of Prisma requires ${database} ${finding.oldestSupported} or later. This database runs ${database} ${finding.databaseVersion}. Upgrade the database to ${database} ${finding.oldestSupported} or later.`;
    case 'version-not-read':
      return `Prisma could not read this database's ${database} version, so it cannot check that the database provides what your contract requires. Check that the connection reaches a ${database} database, and that ${finding.versionQuery} returns its version there.`;
    default: {
      const later: FutureCase = finding.kind;
      throw new InvariantError(`A database finding of kind "${later}" has no wording.`);
    }
  }
}

/** What a database does not provide of what a contract requires, and what to do about it, one finding after another. */
export function databaseCapabilitiesNotProvidedText(
  notProvided: DatabaseCapabilitiesNotProvided,
): string {
  return notProvided.findings
    .map((finding) => findingText(notProvided.database, finding))
    .join(' ');
}

/** The issue at `path` for a database that does not provide what the contract requires, with `expected` as its subject and its text rendered from `notProvided`. */
export function databaseCapabilitiesNotProvidedIssue(input: {
  readonly path: readonly string[];
  readonly expected: DiffableNode;
  readonly notProvided: DatabaseCapabilitiesNotProvided;
}): SchemaDiffIssue {
  return {
    path: input.path,
    expected: input.expected,
    explanation: {
      text: databaseCapabilitiesNotProvidedText(input.notProvided),
      cause: 'database-capabilities-not-provided',
      notProvided: input.notProvided,
    },
  };
}
