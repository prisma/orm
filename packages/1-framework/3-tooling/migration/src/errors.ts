import { CliStructuredError } from '@internal/errors/control';
import {
  ACCESS_WIDENING_LEVELS,
  APP_SPACE_ID,
  CHANGE_STRATEGIES,
  CONTRACT_SNAPSHOTS_DIRNAME,
  DATA_LOSS_LEVELS,
  DATA_PROTECTION_KEYS,
  DATABASE_POLICIES_KEYS,
  type DeclaredDatabasePoliciesIssue,
  isPrismaContractSpace,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { NextAction } from '@internal/utils/structured-error';
import { isStructuredError } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL, UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { basename, dirname, relative } from 'pathe';
import type { InstalledSpacePosition } from './classify-installed-space-row';
import type { MigrationGraph } from './graph';
import type { UnsatisfiedInvariants } from './migration-graph';

const EXTENSION_UPGRADE_GUIDES_URL = `${UPGRADE_GUIDES_URL}/extension`;

const ADD_CONFIG = 'add the `--config <path>` that you gave the command that failed, if any';

/** Who can write the files of a migration package again. */
interface PackageSource {
  /** Whether the package has the `migration.ts` that writes its other files. An extension's migration in an application has none. */
  readonly hasMigrationTs: boolean;
  /** Whether `migration.json` cannot be read. `migration.ts` reads it first, to keep its creation time, and would fail as well. */
  readonly manifestIsUnreadable: boolean;
}

const isInApplicationSpace = (packageDir: string) => basename(dirname(packageDir)) === APP_SPACE_ID;

/**
 * How a migration package whose files are wrong is put right. Restoring it is always right. Its `migration.ts` writes `migration.json` and `ops.json` again, but that can give the migration a new hash, which the ledger of a database that applied it does not know. An extension's migration is written again by `contract emit`, which writes a migration folder only where it is missing.
 */
function packageRepairActions(dir: string, source: PackageSource): readonly NextAction[] {
  const relativeDir = relative(process.cwd(), dir);
  const restore: NextAction = {
    kind: 'user-choice',
    label: 'Restore the migration package from version control',
  };
  if (source.hasMigrationTs) {
    return [
      restore,
      {
        kind: 'run-command',
        label: source.manifestIsUnreadable
          ? `Or, if no database has applied the migration, delete its migration.json and run this command, which writes migration.json and ops.json again with a new creation time, so the migration gets a new hash; ${ADD_CONFIG}`
          : `Or, if no database has applied the migration, run this command, which writes migration.json and ops.json again and can give the migration a new hash; ${ADD_CONFIG}`,
        command: `node "${relativeDir}/migration.ts"`,
      },
    ];
  }
  if (isInApplicationSpace(dir)) return [restore];
  return [
    restore,
    {
      kind: 'run-command',
      label: `Or delete the folder ${relativeDir} and run this command, which emits contract.json from the contract source and writes the folder again from the installed extension when that version of the extension ships this migration`,
      command: '{bin} contract emit',
    },
    {
      kind: 'user-choice',
      label: 'Or install a version of the extension that ships its migrations',
    },
  ];
}

const isManifest = (filePath: string) => basename(filePath) === 'migration.json';

const isContractSnapshot = (filePath: string) =>
  basename(dirname(dirname(filePath))) === CONTRACT_SNAPSHOTS_DIRNAME;

const isHeadRef = (filePath: string) =>
  basename(filePath) === 'head.json' && basename(dirname(filePath)) === 'refs';

/** The advice of a migration tools error. It needs `nextActions` or `fix`; `fix` is allowed only until every error has moved to `nextActions`. */
type MigrationToolsAdvice =
  | { readonly fix: string; readonly nextActions?: readonly NextAction[] }
  | { readonly fix?: never; readonly nextActions: readonly NextAction[] };

/**
 * Structured error for migration tooling operations.
 *
 * Follows the NAMESPACE.SUBCODE convention from ADR 239. All codes live under
 * the MIGRATION namespace. These are tooling-time errors (file I/O, hash
 * verification, migration history reconstruction), distinct from the runtime
 * MIGRATION.* codes for apply-time failures (PRECHECK_FAILED, POSTCHECK_FAILED,
 * etc.).
 *
 * Fields:
 * - code:     Stable machine-readable code (MIGRATION.SUBCODE)
 * - category: Always 'MIGRATION'
 * - why:      Explains the cause in plain language
 * - fix, nextActions: What to do; at least one of the two
 * - meta:     Machine-readable structured data for agents
 */
export class MigrationToolsError extends CliStructuredError {
  readonly category: 'MIGRATION';
  declare readonly code: `MIGRATION.${string}`;
  declare readonly why: string;

  constructor(
    code: `MIGRATION.${string}`,
    summary: string,
    options: {
      readonly why: string;
      readonly meta?: Record<string, unknown>;
      readonly cause?: unknown;
    } & MigrationToolsAdvice,
  ) {
    super(code, summary, options);
    this.category = 'MIGRATION';
  }

  static override is(error: unknown): error is MigrationToolsError {
    return (
      CliStructuredError.is(error) &&
      'category' in error &&
      error.category === 'MIGRATION' &&
      error.code.startsWith('MIGRATION.')
    );
  }
}

export function errorDirectoryExists(dir: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.DIR_EXISTS', 'Migration directory already exists', {
    why: `The directory "${dir}" already exists. Each migration must have a unique directory.`,
    nextActions: [
      {
        kind: 'user-choice',
        label: 'Use --name to pick a different name, or delete the existing directory and re-run.',
      },
    ],
    meta: { dir },
  });
}

export function errorScaffoldRuntimeUnknown(runtime: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN',
    `No shebang for the runtime "${runtime}"`,
    {
      why: `A migration file can start with a shebang for node or bun, and "${runtime}" is none of them.`,
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Pass "node" or "bun", or the runtime detectScaffoldRuntime() returns.',
        },
      ],
      meta: { runtime },
    },
  );
}

export function errorMissingFile(
  file: string,
  dir: string,
  hasMigrationTs: boolean,
): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.FILE_MISSING', `Missing ${file}`, {
    why: `Expected "${file}" in "${dir}" but the file does not exist.`,
    nextActions: [
      ...packageRepairActions(dir, { hasMigrationTs, manifestIsUnreadable: false }),
      ...(!hasMigrationTs && isInApplicationSpace(dir)
        ? [
            {
              kind: 'user-choice' as const,
              label:
                'Or delete the directory if the migration is unwanted and the source TypeScript is gone.',
            },
          ]
        : []),
    ],
    meta: { file, dir },
  });
}

/** `MIGRATION.INVALID_JSON` for a contract snapshot, a head ref, or the `migration.json` that a running `migration.ts` reads. */
export function errorInvalidJson(filePath: string, parseError: string): MigrationToolsError {
  if (isContractSnapshot(filePath)) {
    return invalidJson(filePath, parseError, [
      { kind: 'user-choice', label: 'Restore the snapshot from version control' },
      ...REWRITE_SNAPSHOT_ACTIONS,
    ]);
  }
  if (isHeadRef(filePath)) {
    return invalidJson(filePath, parseError, [
      { kind: 'user-choice', label: 'Restore refs/head.json from version control' },
      {
        kind: 'run-command',
        label:
          "Or, in an application, run this command without `--output-path`, which emits contract.json from the contract source and writes each installed extension's refs/head.json again",
        command: '{bin} contract emit',
      },
      {
        kind: 'user-choice',
        label: 'Or, in an extension package, re-run its contract-space build',
      },
    ]);
  }
  return errorInvalidPackageJson(filePath, parseError, true);
}

/** `MIGRATION.INVALID_JSON` for the `migration.json` or `ops.json` of a migration package. */
export function errorInvalidPackageJson(
  filePath: string,
  parseError: string,
  hasMigrationTs: boolean,
): MigrationToolsError {
  return invalidJson(
    filePath,
    parseError,
    packageRepairActions(dirname(filePath), {
      hasMigrationTs,
      manifestIsUnreadable: isManifest(filePath),
    }),
  );
}

function invalidJson(
  filePath: string,
  parseError: string,
  nextActions: readonly NextAction[],
): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_JSON', 'Invalid JSON in migration file', {
    why: `Failed to parse "${filePath}": ${parseError}`,
    nextActions,
    meta: { filePath, parseError },
  });
}

export function errorInvalidManifest(
  filePath: string,
  reason: string,
  hasMigrationTs: boolean,
): MigrationToolsError {
  return invalidManifest(
    filePath,
    reason,
    packageRepairActions(dirname(filePath), {
      hasMigrationTs,
      manifestIsUnreadable: isManifest(filePath),
    }),
  );
}

/** `MIGRATION.INVALID_MANIFEST` for a migration in an extension's package, which the application cannot change. `file` names it for a person and is no path in the project. */
export function errorInvalidBundledManifest(file: string, reason: string): MigrationToolsError {
  return invalidManifest(file, reason, [
    {
      kind: 'user-choice',
      label: 'Install another version of the extension, or ask its author to publish a correct one',
    },
    {
      kind: 'user-choice',
      label:
        "Or, if you are the extension's author, run its contract-space build again and publish a new version",
    },
  ]);
}

function invalidManifest(
  filePath: string,
  reason: string,
  nextActions: readonly NextAction[],
): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_MANIFEST', 'Invalid migration manifest', {
    why: `Migration manifest at "${filePath}" is invalid: ${reason}`,
    nextActions,
    meta: { filePath, reason },
  });
}

export function errorDescribeMissingEndContract(): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.DESCRIBE_INVALID',
    'Migration.describe(): provide endContractJson or override describe() — a migration needs a destination contract hash.',
    {
      why: 'Migration.describe() was called on a migration that carries no endContractJson and does not override describe(), so no destination contract hash can be derived.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Set endContractJson on the migration, or override describe() to return the { from, to } metadata explicitly.',
        },
      ],
      meta: { reason: 'missing-end-contract' },
    },
  );
}

export function errorDescribeInvalidMetadata(summary: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.DESCRIBE_INVALID',
    `describe() returned invalid metadata: ${summary}`,
    {
      why: `The migration's describe() returned metadata that failed schema validation: ${summary}.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Ensure describe() returns { from: string | null, to: string } with valid contract hashes.',
        },
      ],
      meta: { reason: 'invalid-metadata', summary },
    },
  );
}

export function errorOperationsNotArray(): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.PLAN_NOT_ARRAY', 'operations must be an array', {
    why: "The migration instance's `operations` getter returned a non-array value.",
    nextActions: [
      {
        kind: 'user-choice',
        label: 'Ensure the `operations` getter returns an array of migration operations.',
      },
    ],
    meta: {},
  });
}

export function errorSpaceHeadRefMissing(spaceId: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.CHECK_HEAD_REF_MISSING',
    `Contract space "${spaceId}" has no head ref; its contract cannot be resolved from the snapshot store without one.`,
    {
      why: `Contract space "${spaceId}" declares no refs/head.json, so there is no hash to resolve its contract against the snapshot store.`,
      nextActions: [
        {
          kind: 'run-command',
          label:
            "In an application, run this command without `--output-path`, which writes each installed extension's refs/head.json again",
          command: '{bin} contract emit',
        },
        {
          kind: 'user-choice',
          label: 'In an extension package, re-run its contract-space build',
        },
        {
          kind: 'user-choice',
          label: 'Or restore refs/head.json from version control.',
        },
      ],
      meta: { spaceId },
    },
  );
}

export function errorInvalidOperationEntry(index: number, reason: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.INVALID_OPERATION_ENTRY',
    'Migration operation entry is malformed',
    {
      why: `Operation at index ${index} returned by the migration class failed schema validation: ${reason}.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            "Update the migration class so each entry of `operations` carries `id` (string), `label` (string), and `operationClass` (one of 'additive' | 'widening' | 'destructive' | 'data').",
        },
      ],
      meta: { index, reason },
    },
  );
}

export function errorInvalidSlug(slug: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_NAME', 'Invalid migration name', {
    why: `The slug "${slug}" contains no valid characters after sanitization (only a-z, 0-9 are kept).`,
    nextActions: [
      {
        kind: 'user-choice',
        label: 'Provide a name with at least one alphanumeric character, e.g. --name add_users.',
      },
    ],
    meta: { slug },
  });
}

export function errorInvalidDestName(destName: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_DEST_NAME', 'Invalid copy destination name', {
    why: `The destination name "${destName}" must be a single path segment (no ".." or directory separators).`,
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'Use a simple file name such as "contract.json" for each destination in the copy list.',
      },
    ],
    meta: { destName },
  });
}

export function errorInvalidSpaceId(spaceId: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.INVALID_SPACE_ID',
    'Invalid contract space identifier',
    {
      why: `The space id "${spaceId}" does not match the required pattern /^[a-z][a-z0-9_-]{0,63}$/. Space ids are used as filesystem directory names under \`migrations/\`, so the pattern is conservative on purpose.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pick a lowercase identifier that begins with a letter and contains only lowercase letters, digits, hyphens, or underscores; max 64 characters total.',
        },
      ],
      meta: { spaceId },
    },
  );
}

export function errorDescriptorHeadHashMismatch(args: {
  readonly extensionId: string;
  readonly recomputedHash: string;
  readonly headRefHash: string;
}): MigrationToolsError {
  const { extensionId, recomputedHash, headRefHash } = args;
  return new MigrationToolsError(
    'MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH',
    "Extension descriptor's headRef.hash does not match its contractJson",
    {
      why: `The extension "${extensionId}" names its contract by the hash ${headRefHash}, but this release of Prisma computes ${recomputedHash} for it. The extension was most likely built for an earlier release of Prisma 8, whose hash rules differ; otherwise its contract changed without its build running again.`,
      nextActions: [
        {
          kind: 'open-url',
          label: `In an application, upgrade "${extensionId}" to its version for this release of Prisma, as the app upgrade instructions say; if there is none, ask its author to publish one`,
          url: APP_UPGRADE_GUIDES_URL,
        },
        {
          kind: 'open-url',
          label:
            "If you are the extension's author, follow the extension upgrade instructions of each release since the one it was built for, which rewrite every contract hash, and publish a new version",
          url: EXTENSION_UPGRADE_GUIDES_URL,
        },
        {
          kind: 'user-choice',
          label:
            "Or, if you are the extension's author and it was built for this release, run its build again and publish a new version",
        },
      ],
      meta: { extensionId, recomputedHash, headRefHash },
    },
  );
}

function unreachableAdvice(
  reason: string,
  recorded: string,
  headRefHash: string,
  prismaRecords: boolean,
): { readonly why: string; readonly nextActions: readonly NextAction[] } {
  const theyRecord = prismaRecords ? 'They also record' : 'The row also records';
  const theirLedger = prismaRecords ? 'Their ledger' : "The space's ledger";
  switch (reason) {
    case 'laterMajor':
      return {
        why: `${recorded} ${theyRecord} an invariant that no migration of the installed packages provides, which only a release of a later major version of Prisma writes. That release changed these records in a way this release cannot read.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Use the release of the later major version that changed this database, or a newer one, for every command against it.',
          },
        ],
      };
    case 'unknownContract':
      return {
        why: `${recorded} ${theirLedger} never recorded ${headRefHash}, so no release of this major version brought the database there from this release's form; a release of another major version, or a change by hand, did.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Use the Prisma release that last changed this database, or a newer one, and run the command again.',
          },
        ],
      };
    default:
      throw new InvariantError(`An installed space is unreachable for the reason "${reason}".`);
  }
}

export function errorInstalledSpaceUnreachable(args: {
  readonly spaceId: string;
  readonly signatureHash: string;
  readonly headRefHash: string;
  readonly reason: Extract<InstalledSpacePosition, { readonly kind: 'unreachable' }>['reason'];
}): MigrationToolsError {
  const { spaceId, signatureHash, headRefHash, reason } = args;
  const prismaRecords = isPrismaContractSpace(spaceId);
  const records = prismaRecords
    ? 'The records Prisma keeps for itself in this database are'
    : `The database records contract space "${spaceId}"`;
  const recorded = `${records} at contract ${signatureHash}, which the installed Prisma packages never reach: their newest is ${headRefHash}.`;
  const { why, nextActions } = unreachableAdvice(reason, recorded, headRefHash, prismaRecords);
  return new MigrationToolsError(
    'MIGRATION.INSTALLED_SPACE_UNREACHABLE',
    `${prismaRecords ? 'The records Prisma keeps for itself in this database are' : `The database's contract space "${spaceId}" is`} at a contract the installed Prisma does not know`,
    {
      why,
      nextActions,
      meta: { spaceId, signature: { storageHash: signatureHash }, headRefHash, reason },
    },
  );
}

export function errorDuplicateSpaceId(spaceId: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.DUPLICATE_SPACE_ID',
    'Duplicate contract space identifier',
    {
      why: `The space id "${spaceId}" appears more than once in the per-space planner input. Each space id must be unique across the inputs (the per-space planner emits one output entry per id).`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Deduplicate the inputs before passing them to `planAllSpaces` — typically by checking your `extensions` declaration for repeated entries.',
        },
      ],
      meta: { spaceId },
    },
  );
}

export function errorSameSourceAndTarget(dir: string, hash: string): MigrationToolsError {
  const dirName = basename(dir);
  return new MigrationToolsError(
    'MIGRATION.SAME_SOURCE_AND_TARGET',
    'Migration without data-transform operations has same source and target',
    {
      why: `Migration "${dirName}" has from === to === "${hash}" and declares no data-transform operations. Self-edges are only allowed when the migration runs at least one dataTransform — otherwise the migration is a no-op.`,
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Either change the contract so from ≠ to, or add a dataTransform op.',
        },
        {
          kind: 'run-command',
          label:
            'Then re-emit the package, adding the `--config <path>` you gave this command, if any',
          command: `node "${relative(process.cwd(), dir)}/migration.ts"`,
        },
        {
          kind: 'user-choice',
          label: 'Or delete the directory if the migration is unwanted.',
        },
      ],
      meta: { dirName, storageHash: hash },
    },
  );
}

export function errorInvalidRefs(refsPath: string, reason: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_REFS', 'Invalid refs.json', {
    why: `refs.json at "${refsPath}" is invalid: ${reason}`,
    nextActions: [
      {
        kind: 'edit-file',
        label:
          'Ensure refs.json is a flat object mapping valid ref names to contract hash strings.',
      },
    ],
    meta: { path: refsPath, reason },
  });
}

function alternatives(values: readonly string[], conjunction: 'or' | 'and' = 'or'): string {
  const quoted = values.map((value) => JSON.stringify(value));
  return quoted.length === 1
    ? (quoted[0] ?? '')
    : `${quoted.slice(0, -1).join(', ')} ${conjunction} ${quoted.at(-1)}`;
}

const REF_FILE_SHAPE =
  'Make the ref file valid JSON of the form { "formatVersion": 1, "hash": "<64 hex chars>", "invariants": ["..."] }, with an optional "policies" object.';

type DatabasePoliciesKey = (typeof DATABASE_POLICIES_KEYS)[number];
type DataProtectionKey = (typeof DATA_PROTECTION_KEYS)[number];

const DATA_PROTECTION_VALUES: Readonly<Record<DataProtectionKey, readonly string[]>> = {
  dataLoss: DATA_LOSS_LEVELS,
  accessWidening: ACCESS_WIDENING_LEVELS,
};

/** How to correct each top-level key of a ref's `policies`, given its key path as printed. */
const POLICY_KEY_CORRECTIONS: Readonly<Record<DatabasePoliciesKey, (key: string) => string>> = {
  change: (key) =>
    `Set ${key} to a non-empty list whose items are ${alternatives(CHANGE_STRATEGIES)}.`,
  dataProtection: (key) =>
    `Set ${key} to an object with ${alternatives(DATA_PROTECTION_KEYS, 'and')}, each optional.`,
};

function isOneOf<T extends string>(values: readonly T[], value: string | undefined): value is T {
  return values.some((candidate) => candidate === value);
}

/** How to correct one invalid key of a ref's `policies`: its allowed values, or its removal when the key is not one a declaration has. */
function policyIssueCorrection({ path }: DeclaredDatabasePoliciesIssue): string {
  if (path === '') {
    return `Set policies to an object with ${alternatives(DATABASE_POLICIES_KEYS, 'and')}, each optional.`;
  }
  const key = `policies.${path}`;
  const [first, second, ...rest] = path.split('.');
  if (/^change\[\d+\]$/.test(path)) return `Set ${key} to ${alternatives(CHANGE_STRATEGIES)}.`;
  if (second === undefined && isOneOf(DATABASE_POLICIES_KEYS, first)) {
    return POLICY_KEY_CORRECTIONS[first](key);
  }
  if (first === 'dataProtection' && rest.length === 0 && isOneOf(DATA_PROTECTION_KEYS, second)) {
    return `Set ${key} to ${alternatives(DATA_PROTECTION_VALUES[second])}.`;
  }
  return `Remove ${key}.`;
}

/** `MIGRATION.INVALID_REF_FILE`; `policyIssues` are the invalid keys of the ref's `policies`, which the advice names. */
export function errorInvalidRefFile(
  filePath: string,
  reason: string,
  policyIssues: readonly DeclaredDatabasePoliciesIssue[] = [],
): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_REF_FILE', 'Invalid ref file', {
    why: `Ref file at "${filePath}" is invalid: ${reason}`,
    nextActions: [
      {
        kind: 'user-choice',
        label:
          policyIssues.length === 0
            ? REF_FILE_SHAPE
            : policyIssues.map(policyIssueCorrection).join(' '),
      },
    ],
    meta: { path: filePath, reason },
  });
}

export function errorInvalidRefName(refName: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_REF_NAME', 'Invalid ref name', {
    why: `Ref name "${refName}" is invalid. Names must be lowercase alphanumeric with hyphens or forward slashes (no "." or ".." segments).`,
    nextActions: [
      {
        kind: 'user-choice',
        label: 'Use a valid ref name (e.g., "staging", "envs/production").',
      },
    ],
    meta: { ref: { name: refName } },
  });
}

export function errorInvalidRefValue(value: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_REF_VALUE', 'Invalid ref value', {
    why: `Ref value "${value}" is not a valid contract hash. Values must be a 64-character hex digest or "empty".`,
    nextActions: [
      {
        kind: 'run-command',
        label: 'Emit the contract to obtain a valid storage hash',
        command: '{bin} contract emit',
      },
      {
        kind: 'run-command',
        label: 'Or list existing migrations to reuse one of their hashes',
        command: '{bin} migration list',
      },
    ],
    meta: { value },
  });
}

export function errorDuplicateMigrationHash(migrationHash: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.DUPLICATE_MIGRATION_HASH',
    'Duplicate migrationHash in migration graph',
    {
      why: `Multiple migrations share migrationHash "${migrationHash}". Each migration must have a unique content-addressed identity.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Regenerate one of the conflicting migrations so each migrationHash is unique, then re-run migration commands.',
        },
      ],
      meta: { migrationHash },
    },
  );
}

export function errorInvalidInvariantId(invariantId: string): MigrationToolsError {
  return new MigrationToolsError('MIGRATION.INVALID_INVARIANT_ID', 'Invalid invariantId', {
    why: `invariantId ${JSON.stringify(invariantId)} is invalid. Ids must be non-empty and contain no whitespace or control characters (including Unicode whitespace like NBSP); other content (kebab-case, camelCase, namespaced, Unicode letters) is allowed.`,
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'Pick an invariantId without spaces, tabs, newlines, or control characters — e.g. "backfill-user-phone", "users/backfill-phone", or "BackfillUserPhone".',
      },
    ],
    meta: { invariantId },
  });
}

export function errorDuplicateInvariantInEdge(invariantId: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.DUPLICATE_INVARIANT_IN_EDGE',
    'Duplicate invariantId on a single migration',
    {
      why: `invariantId "${invariantId}" is declared by more than one dataTransform on the same migration. The contract signature stores invariants as a set and the routing layer treats them as edge-level, so two ops cannot share a routing identity.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Rename one of the conflicting dataTransform invariantIds, or drop invariantId on the op that does not need to be routing-visible.',
        },
      ],
      meta: { invariantId },
    },
  );
}

export function errorProvidedInvariantsMismatch(
  filePath: string,
  stored: readonly string[],
  derived: readonly string[],
  hasMigrationTs: boolean,
): MigrationToolsError {
  const storedSet = new Set(stored);
  const derivedSet = new Set(derived);
  const missing = [...derivedSet].filter((id) => !storedSet.has(id));
  const extra = [...storedSet].filter((id) => !derivedSet.has(id));
  // When sets agree but arrays don't, the only difference is ordering — call
  // it out so the reader doesn't stare at two visually-identical arrays.
  // Canonical providedInvariants is sorted ascending; a manifest with the
  // same ids in a different order is still a mismatch (the hash check would
  // also fail), but the human-readable diagnostic is otherwise unhelpful.
  const orderingOnly = missing.length === 0 && extra.length === 0;
  const why = orderingOnly
    ? `migration.json at "${filePath}" stores providedInvariants ${JSON.stringify(stored)}, but the canonical value derived from ops.json is ${JSON.stringify(derived)} — same ids, different order. Canonical providedInvariants is sorted ascending.`
    : `migration.json at "${filePath}" stores providedInvariants ${JSON.stringify(stored)}, but the value derived from ops.json is ${JSON.stringify(derived)}. The manifest copy was likely hand-edited without re-emitting.`;
  return new MigrationToolsError(
    'MIGRATION.PROVIDED_INVARIANTS_MISMATCH',
    'providedInvariants on migration.json disagrees with ops.json',
    {
      why,
      nextActions: packageRepairActions(dirname(filePath), {
        hasMigrationTs,
        manifestIsUnreadable: false,
      }),
      meta: { filePath, stored, derived, difference: { missing, extra } },
    },
  );
}

/**
 * Wire-shape edge surfaced through the JSON envelope's
 * `meta.structuralPath` of `MIGRATION.NO_INVARIANT_PATH`. Slim by design —
 * authoring metadata (`createdAt`) lives on `MigrationEdge` but is
 * intentionally dropped here so the envelope stays stable across
 * graph-internal refactors.
 *
 * Stability: any field added here is part of the public CLI JSON contract.
 * Callers (CLI consumers, agents) must be able to treat
 * `(dirName, migrationHash, from, to, invariants)` as the canonical shape.
 */
export interface NoInvariantPathStructuralEdge {
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
  readonly invariants: readonly string[];
}

/** The migrations that provide one invariant, by directory name. */
export interface NoInvariantPathProvider {
  readonly invariantId: string;
  readonly migrations: readonly string[];
}

/**
 * Why no route from `fromHash` to `targetHash` provides the invariants a target requires. `missing`
 * holds the ids no route provides; it is empty when each id is on some route but no one route
 * provides them all. `providedBy` names the migrations that provide each required id the
 * structural path does not, which a migration added on every route must provide.
 */
export interface NoInvariantPath {
  readonly spaceId: string;
  readonly refName?: string;
  readonly fromHash: string;
  readonly targetHash: string;
  /** The invariants the target requires that the database does not record, sorted. */
  readonly required: readonly string[];
  readonly missing: readonly string[];
  readonly providedBy: readonly NoInvariantPathProvider[];
  /** The route `db migrate` takes when invariants are ignored. */
  readonly structuralPath: readonly NoInvariantPathStructuralEdge[];
}

/** One space whose migrations reach `targetHash` from `fromHash`, but by no route that provides every one of `required`. */
export interface NoInvariantPathInput {
  readonly spaceId: string;
  readonly fromHash: string;
  readonly targetHash: string;
  /** The invariants the target requires that the database does not record. */
  readonly required: readonly string[];
  readonly refName?: string | undefined;
  /** The pathfinder's account of why no route provides them. */
  readonly unsatisfied: UnsatisfiedInvariants;
}

/** The payload of `MIGRATION.NO_INVARIANT_PATH`, from the pathfinder's unsatisfiable outcome. */
export function noInvariantPathOf(input: NoInvariantPathInput): NoInvariantPath {
  const { unsatisfied } = input;
  return {
    spaceId: input.spaceId,
    ...ifDefined('refName', input.refName),
    fromHash: input.fromHash,
    targetHash: input.targetHash,
    required: [...new Set(input.required)].sort(),
    missing: unsatisfied.missing,
    providedBy: unsatisfied.providedBy.map(({ invariantId, edges }) => ({
      invariantId,
      migrations: [...new Set(edges.map((edge) => edge.dirName))].sort(),
    })),
    structuralPath: unsatisfied.structuralPath.map(
      ({ dirName, migrationHash, from, to, invariants }) => ({
        dirName,
        migrationHash,
        from,
        to,
        invariants,
      }),
    ),
  };
}

function providersText(path: NoInvariantPath): string {
  const atTarget = path.fromHash === path.targetHash;
  const missing = new Set(path.missing);
  return path.providedBy
    .map(({ invariantId, migrations }) => {
      const id = JSON.stringify(invariantId);
      if (migrations.length === 0) return `No migration provides ${id}.`;
      const one = migrations.length === 1;
      const who = `${one ? 'Migration' : 'Migrations'} ${migrations.join(', ')} ${one ? 'provides' : 'provide'} ${id}`;
      if (!missing.has(invariantId)) {
        const also = path.missing.length > 0 ? 'also ' : '';
        return `The path \`db migrate\` takes is ${also}missing ${id}. ${who}, on ${one ? 'another path' : 'other paths'}.`;
      }
      if (atTarget) {
        return `${who}, but ${one ? 'it does not' : 'none of them does'} start and end at that contract.`;
      }
      return `${who}, but ${one ? 'it is not' : 'none of them is'} on any such path.`;
    })
    .join(' ');
}

function noInvariantPathWhy(path: NoInvariantPath): string {
  const subject = path.refName === undefined ? 'The target' : `Ref \`${path.refName}\``;
  const destination =
    path.refName === undefined
      ? `the target "${path.targetHash}"`
      : `\`${path.refName}\` ("${path.targetHash}")`;
  const requires = `${subject} requires data changes the database's contract signature does not record: ${quotedList(path.required)}.`;
  const from = `the database's contract ("${path.fromHash}")`;
  if (path.missing.length === 0) {
    return `${requires} Each one is on some path from ${from} to ${destination}, but no single path has them all. ${providersText(path)}`;
  }
  const missing = quotedList(path.missing);
  const route =
    path.fromHash === path.targetHash
      ? `The database is already at ${destination}. Only a migration from that contract to itself can provide ${missing} now, and none does.`
      : `No path from ${from} to ${destination} provides ${missing}.`;
  return `${requires} ${route} ${providersText(path)}`;
}

/**
 * No route to the target provides the invariants it requires. The caller writes the advice: the CLI
 * knows its commands, and an extension space's migrations come with the extension, so its caller
 * writes the why as well.
 */
export function errorNoInvariantPath(
  path: NoInvariantPath,
  advice: MigrationToolsAdvice & {
    /** An extension space, whose migrations come with the extension, so its caller writes the why. */
    readonly extension?: { readonly why: string };
  },
): MigrationToolsError {
  const { extension, ...whatToDo } = advice;
  return new MigrationToolsError(
    'MIGRATION.NO_INVARIANT_PATH',
    extension === undefined
      ? `No migration path to ${path.refName === undefined ? 'the target' : `\`${path.refName}\``} provides every data change it requires`
      : `The migrations of extension space "${path.spaceId}" have no path that provides every data change the extension requires`,
    {
      why: extension?.why ?? noInvariantPathWhy(path),
      ...whatToDo,
      meta: {
        spaceId: path.spaceId,
        fromHash: path.fromHash,
        targetHash: path.targetHash,
        required: path.required,
        missing: path.missing,
        providedBy: path.providedBy,
        structuralPath: path.structuralPath,
        ...ifDefined('ref', path.refName === undefined ? undefined : { name: path.refName }),
      },
    },
  );
}

function quotedList(ids: readonly string[]): string {
  return ids.map((id) => JSON.stringify(id)).join(', ');
}

interface UnknownInvariantArgs {
  readonly refName: string;
  readonly unknown: readonly string[];
  /** The ids migrations on disk provide. */
  readonly declared: readonly string[];
}

/** A deploy to the ref ends at the ref's contract, so a migration that provides an id for it starts and ends there; `migration new` ends at the emitted contract. */
function newMigrationAtRefContract(refName: string): NextAction {
  return {
    kind: 'run-command',
    label:
      "Or, if a database has applied that migration, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run this command, add a dataTransform with the id to the migration.ts it writes, and run that file with node",
    command: `{bin} migration new --from ${refName} --name <name>`,
  };
}

function unknownInvariantParts({ refName, unknown, declared }: UnknownInvariantArgs) {
  return {
    provided:
      declared.length === 0
        ? 'No migration provides an invariant.'
        : `Migrations provide ${quotedList(declared)}.`,
    meta: { unknown, declared, ref: { name: refName } },
  };
}

/**
 * A ref requires invariants no migration provides. Its advice may name `ref invariant delete`, and only to replace a misspelt id: deleting an id a migration provides would let a deploy skip its data change.
 */
export function errorUnknownInvariant(args: UnknownInvariantArgs): MigrationToolsError {
  const { provided, meta } = unknownInvariantParts(args);
  return new MigrationToolsError(
    'MIGRATION.UNKNOWN_INVARIANT',
    'Ref requires invariants no migration provides',
    {
      why: `Ref "${args.refName}" requires invariants no migration provides: ${quotedList(args.unknown)}. ${provided}`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If you wrote a dataTransform with this invariantId in a migration no database has applied, run its migration.ts with node so its migration.json lists it',
        },
        newMigrationAtRefContract(args.refName),
        {
          kind: 'run-command',
          label: 'If an id is misspelt, replace it: first delete the misspelt id',
          command: `{bin} migration ref invariant delete ${args.refName} <misspelt-id>`,
        },
        {
          kind: 'run-command',
          label: 'Then, if an id is misspelt, add the id that replaces it',
          command: `{bin} migration ref invariant add ${args.refName} <id>`,
        },
      ],
      meta,
    },
  );
}

/**
 * `migration ref invariant add` was given invariants no migration provides. Its advice never names deleting an id. `addCommand` is the command to run again, with each id quoted for a shell, since an id may hold any character but whitespace and control characters.
 */
export function errorUnknownInvariantToAdd(
  args: UnknownInvariantArgs & { readonly addCommand: string },
): MigrationToolsError {
  const { provided, meta } = unknownInvariantParts(args);
  const one = args.unknown.length === 1;
  return new MigrationToolsError(
    'MIGRATION.UNKNOWN_INVARIANT',
    one ? 'No migration provides this invariant' : 'No migration provides these invariants',
    {
      why: `No migration provides ${quotedList(args.unknown)}, so the ref cannot require ${one ? 'it' : 'them'}. ${provided}`,
      nextActions: [
        {
          kind: 'run-command',
          label:
            'If you just wrote the dataTransform in a migration no database has applied, run its migration.ts with node, then run this command again',
          command: args.addCommand,
        },
        newMigrationAtRefContract(args.refName),
        {
          kind: 'run-command',
          label: 'Then, if a database has applied that migration, run this command again',
          command: args.addCommand,
        },
        {
          kind: 'user-choice',
          label: 'If an id is misspelt, name the id a migration provides.',
        },
      ],
      meta,
    },
  );
}

export function errorMigrationHashMismatch(
  dir: string,
  storedHash: string,
  computedHash: string,
  hasMigrationTs: boolean,
): MigrationToolsError {
  // Render a cwd-relative path in the human-readable diagnostic so users
  // running CLI commands from the project root see a familiar short path.
  // Keep the absolute path in `meta.dir` for machine consumers.
  const relativeDir = relative(process.cwd(), dir);
  return new MigrationToolsError('MIGRATION.HASH_MISMATCH', 'Migration package is corrupt', {
    why: `Stored migrationHash "${storedHash}" does not match the recomputed hash "${computedHash}" for "${relativeDir}". The migration.json or ops.json has been edited or partially written since emit.`,
    nextActions: packageRepairActions(dir, { hasMigrationTs, manifestIsUnreadable: false }),
    meta: { dir, storedHash, computedHash },
  });
}

/**
 * A ref name that resolves to nothing: no pointer file named `refName`
 * exists, and the hash being resolved (the `contractAt` argument, used as a
 * fallback when the pointer is absent) is not a node in the migration graph
 * either. There is no contract to materialize.
 */
export function errorRefNotResolvable(refName: string): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.REF_NOT_RESOLVABLE',
    `Ref "${refName}" is not resolvable`,
    {
      why: `Ref "${refName}" has no pointer file, and the hash being resolved is not a node in the migration graph either — there is nothing to materialize a contract from.`,
      nextActions: [
        {
          kind: 'run-command',
          label: `If a migration on disk ends at the contract that the ref "${refName}" should name, create the ref`,
          command: `{bin} migration ref set ${refName} <hash>`,
        },
        {
          kind: 'user-choice',
          label: 'Or pass a hash that is already a node in the migration graph',
        },
        {
          kind: 'user-choice',
          label: `Or, on a database whose migration history does not need to be kept, bring the database and the ref "${refName}" to the emitted contract with \`{bin} db update --advance-ref ${refName}\`, and the --db and --config that you gave, if any; this changes the database and writes no migration`,
        },
      ],
      meta: { ref: { name: refName } },
    },
  );
}

export function errorBundleNotFoundForGraphNode(
  hash: string,
  explicitLabel?: string,
): MigrationToolsError {
  const summary = explicitLabel
    ? `No migration bundle found for reference "${explicitLabel}" (resolved hash: ${hash})`
    : `No migration bundle found for graph node ${hash}`;
  return new MigrationToolsError('MIGRATION.BUNDLE_NOT_FOUND_FOR_GRAPH_NODE', summary, {
    why: `The hash ${hash} is a graph node but no on-disk migration package has a destination (\`to\`) hash matching it.`,
    nextActions: [
      {
        kind: 'user-choice',
        label: 'Provide a ref or hash that corresponds to an existing migration package',
      },
      {
        kind: 'run-command',
        label: 'Or see available migrations',
        command: '{bin} migration list',
      },
    ],
    meta: { storageHash: hash, ...(explicitLabel ? { ref: { name: explicitLabel } } : {}) },
  });
}

/**
 * A contract at `filePath` that failed to load. When the family refused it for its contents, such as defaults its column types do not hold, the refusal's meta (`refusedDefaults`) is kept beside the file path.
 */
export function errorContractDeserializationFailed(
  filePath: string,
  message: string,
  options?: { readonly cause?: unknown },
): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_DESERIALIZATION_FAILED',
    'Contract failed to deserialize',
    {
      why: `Contract at "${filePath}" failed to deserialize: ${message}`,
      nextActions: isContractSnapshot(filePath)
        ? [
            {
              kind: 'user-choice',
              label: 'If the file was edited by hand, restore it from version control',
            },
            {
              kind: 'open-url',
              label:
                'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
              url: APP_UPGRADE_GUIDES_URL,
            },
            ...REWRITE_SNAPSHOT_ACTIONS,
          ]
        : [
            {
              kind: 'run-command',
              label: 'Emit the contract again',
              command: '{bin} contract emit',
            },
            { kind: 'user-choice', label: 'Or restore the file from version control' },
          ],
      meta: { ...refusalMetaOf(options?.cause), filePath, message },
      ...ifDefined('cause', options?.cause),
    },
  );
}

function refusalMetaOf(cause: unknown): Readonly<Record<string, unknown>> | undefined {
  return isStructuredError(cause) && cause.code === 'CONTRACT.VALIDATION_FAILED'
    ? cause.meta
    : undefined;
}

export function errorHashNotInGraph(hash: string, graph: MigrationGraph): MigrationToolsError {
  const reachableHashes = [...graph.nodes].sort();
  const reachableList = reachableHashes.length > 0 ? reachableHashes.join(', ') : '(none)';
  return new MigrationToolsError(
    'MIGRATION.HASH_NOT_IN_GRAPH',
    `Hash "${hash}" is not a node in the migration graph`,
    {
      why: `The migration graph contains nodes ${reachableList}; "${hash}" isn't one of them.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass a hash that is the from-or-to of an on-disk migration bundle, or use --from with a graph-node hash',
          reason: `Graph nodes: ${reachableList}.`,
        },
        {
          kind: 'user-choice',
          label: `Or introduce "${hash}" by planning a migration that ends at it`,
        },
      ],
      meta: { storageHash: hash, reachableHashes },
    },
  );
}

export function errorContractSnapshotMissing(
  storageHash: string,
  expectedPath: string,
): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_SNAPSHOT_MISSING',
    'Contract snapshot is missing',
    {
      why: `Expected a contract snapshot for ${storageHash} at "${expectedPath}" but the file does not exist.`,
      nextActions: [
        {
          kind: 'run-command',
          label: `For an app-space migration planned to the emitted contract, re-emit the contract snapshot: emit that contract again, then run this command, the \`migration plan\` that wrote the migration ending at ${storageHash}, with its \`--from\` and no \`--to\`, then delete the new migration directory it writes, which repeats the existing migration; the snapshot stays. A plan with \`--to\` reads the snapshot, so it cannot re-emit it`,
          command: '{bin} migration plan --from <contract>',
        },
        {
          kind: 'run-command',
          label:
            "For an extension's snapshot in an application, run this command without `--output-path`, which writes the head snapshot of each installed extension again",
          command: '{bin} contract emit',
        },
        {
          kind: 'user-choice',
          label:
            "For an extension's snapshot in an extension package, re-run its contract-space build",
        },
        {
          kind: 'user-choice',
          label:
            'Or restore migrations/snapshots/ from version control; a snapshot of an earlier version of an extension can only be restored from version control',
        },
      ],
      meta: { storageHash, expectedPath },
    },
  );
}

/** Replacing a snapshot failed after the old snapshot was moved aside, and moving it back failed too. */
export function errorContractSnapshotReplaceFailed(args: {
  readonly storageHash: string;
  readonly dir: string;
  readonly previousDir: string;
  readonly cause: unknown;
}): MigrationToolsError {
  const reason = args.cause instanceof Error ? args.cause.message : String(args.cause);
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_SNAPSHOT_REPLACE_FAILED',
    'Contract snapshot could not be replaced',
    {
      why: `Replacing the contract snapshot for ${args.storageHash} at "${args.dir}" failed (${reason}), and the snapshot it was replacing could not be moved back. It is at "${args.previousDir}".`,
      nextActions: [
        {
          kind: 'run-command',
          label: `Write the snapshot again, then delete "${args.previousDir}"`,
          command: '{bin} contract emit',
        },
        {
          kind: 'user-choice',
          label: `Or move "${args.previousDir}" back to "${args.dir}".`,
        },
      ],
      meta: { storageHash: args.storageHash, dir: args.dir, previousDir: args.previousDir },
      cause: args.cause,
    },
  );
}

export function errorContractSnapshotHashMismatch(
  storageHash: string,
  actualHash: string,
  dir: string,
): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_SNAPSHOT_HASH_MISMATCH',
    'Contract snapshot hash mismatch',
    {
      why: `The contract JSON's inner storage.storageHash ("${actualHash}") does not match the requested storage hash ("${storageHash}") for snapshot directory "${dir}".`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass a contractJson whose storage.storageHash equals the storageHash argument passed to writeContractSnapshot — the two must agree by construction.',
        },
      ],
      meta: { storageHash, actualHash, dir },
    },
  );
}

const REWRITE_SNAPSHOT_ACTIONS: readonly NextAction[] = [
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and a migration ends at that contract, delete its folder and write it again (this first applies any pending migrations to the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db migrate --advance-ref db`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and no migration ends at that contract, delete its folder and write it again (this first checks that the database matches contract.json and records that in the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db sign`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'run-command',
    label:
      'Or, if it is the head snapshot of an extension, delete its folder and write it again; this also emits contract.json from the contract source',
    command: '{bin} contract emit',
  },
];

export function errorContractSnapshotContentMismatch(args: {
  readonly storageHash: string;
  readonly computedHash: string;
  readonly jsonPath: string;
}): MigrationToolsError {
  const { storageHash, computedHash, jsonPath } = args;
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH',
    'Contract snapshot content does not match its hash',
    {
      why: `The contract snapshot at "${jsonPath}" is addressed by storage hash ${storageHash}, but its content recomputes to ${computedHash}. Either the project was upgraded from an earlier release of Prisma 8 without the upgrade step that rewrites every contract hash, or the file has been edited (or corrupted) since it was written. A command writes a snapshot only where none exists.`,
      nextActions: [
        {
          kind: 'open-url',
          label:
            'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions of each release since, which rewrite every contract hash',
          url: APP_UPGRADE_GUIDES_URL,
        },
        { kind: 'user-choice', label: 'Otherwise restore the snapshot from version control' },
        ...REWRITE_SNAPSHOT_ACTIONS,
      ],
      meta: { storageHash, computedHash, jsonPath },
    },
  );
}

export function errorMigrationContractViewMissing(
  className: string,
  accessor: 'endContract' | 'startContract',
  jsonField: 'endContractJson' | 'startContractJson',
): MigrationToolsError {
  return new MigrationToolsError(
    'MIGRATION.CONTRACT_VIEW_MISSING',
    `${className}.${accessor} requires ${jsonField}`,
    {
      why: `${className}.${accessor} was read, but this instance has no ${jsonField} to build the view from.`,
      nextActions: [
        {
          kind: 'user-choice',
          label: `Set ${jsonField} to the migration's committed contract JSON, or avoid reading ${accessor} on a migration that overrides describe() and carries no contract.`,
        },
      ],
      meta: { className, accessor, jsonField },
    },
  );
}
