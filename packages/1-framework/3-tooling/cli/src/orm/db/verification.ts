import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import {
  createControlStack,
  issueLabel,
  type SchemaDiffIssue,
  schemaIssuesWhy,
  type VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredErrorCode } from '@internal/utils/structured-error';
import type { Block, TreeNode } from '@prisma/cli-engine';
import type { Diagnostic, NextAction, Result } from '@prisma/cli-engine/protocol';
import { type CliStructuredError, notOk, ok } from '@prisma/cli-engine/protocol';
import {
  errorFromCaught,
  readFailureReportedAsItself,
} from '../../control-api/operations/caught-errors';
import {
  errorConfigValidation,
  errorContractValidationFailed,
  errorDatabaseConnectionRequired,
  errorDriverRequired,
  errorFileNotFound,
} from '../../utils/cli-errors';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { chooseAction, runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';
import { contractPathFor, displayPath } from '../migration/paths';
import { normalizeError } from '../normalize-error';

/**
 * The contract both verification commands read, and where it was read from.
 * `json` is the parsed file as read, for commands that also store it.
 */
export interface EmittedContract {
  readonly contract: Contract;
  readonly json: Record<string, unknown>;
  readonly path: string;
  readonly displayPath: string;
}

/**
 * Reads the emitted contract and hydrates it through the family's
 * `deserializeContract` seam, which is where every other on-disk contract read
 * in this CLI crosses into family types.
 */
export async function readEmittedContract(inputs: {
  readonly config: PrismaConfig;
  readonly cwd: string;
  readonly commandName: string;
}): Promise<Result<EmittedContract, CliStructuredError>> {
  const path = contractPathFor(inputs.config);
  if (path === undefined) {
    return notOk(
      normalizeError(
        errorConfigValidation('contract.output', {
          why: `${inputs.commandName} reads the emitted contract from config.contract.output; the config has no value to read.`,
          section: 'contract',
        }),
      ),
    );
  }
  const relativePath = displayPath(path, inputs.cwd);

  let content: string;
  try {
    content = await readFile(path, 'utf-8');
  } catch (error) {
    const missing = Reflect.get(Object(error), 'code') === 'ENOENT';
    return notOk(
      normalizeError(
        missing
          ? errorFileNotFound(path, {
              why: `Contract file not found at ${path}`,
              fix: `Run \`{bin} contract emit\` to generate ${relativePath}, or update \`contract.output\` in prisma.config.ts`,
            })
          : errorFromCaught(error, (message) => `Failed to read contract file: ${message}`),
      ),
    );
  }

  const familyInstance = inputs.config.family.create(createControlStack(inputs.config));
  try {
    const json = castAs<Record<string, unknown>>(JSON.parse(content));
    return ok({
      contract: familyInstance.deserializeContract(json),
      json,
      path,
      displayPath: relativePath,
    });
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, path);
    if (asItself !== undefined) return notOk(normalizeError(asItself));
    return notOk(
      normalizeError(
        errorContractValidationFailed(
          `Contract at ${path} failed to deserialize: ${error instanceof Error ? error.message : String(error)}`,
          { where: { path }, meta: contractValidationMeta(error) },
        ),
      ),
    );
  }
}

/**
 * The connection and driver both verification commands need. Returns the
 * resolved connection or the precondition failure that stopped the run.
 */
export function requireVerifyConnection(inputs: {
  readonly config: PrismaConfig;
  readonly db: string | undefined;
  readonly commandLine: string;
}): Result<unknown, CliStructuredError> {
  const dbConnection = inputs.db ?? inputs.config.db?.connection;
  if (dbConnection === undefined || dbConnection === '') {
    return notOk(
      normalizeError(
        errorDatabaseConnectionRequired({
          why: `Database connection is required for ${inputs.commandLine} (set db.connection in prisma.config.ts, or pass --db <url>)`,
          missingFlags: ['--db'],
          retryCommand: `{bin} ${inputs.commandLine} --db <url>`,
        }),
      ),
    );
  }
  if (inputs.config.driver === undefined) {
    return notOk(
      normalizeError(
        errorDriverRequired({ why: `Config.driver is required for ${inputs.commandLine}` }),
      ),
    );
  }
  return ok(dbConnection);
}

/**
 * A failure the verification could not recover from — a dropped connection, a driver throw — as a settlement the user can act on, reported as every command reports what it caught, without the connection string.
 */
export function verificationThrow(inputs: {
  readonly error: unknown;
  readonly commandLine: string;
  readonly connection: unknown;
}): CliStructuredError {
  return normalizeError(
    errorFromCaught(
      inputs.error,
      (message) => `Unexpected error during ${inputs.commandLine}: ${message}`,
      typeof inputs.connection === 'string' ? { connection: inputs.connection } : {},
    ),
  );
}

/** Whether an issue says the database does not provide what the contract requires, which no change to its schema fixes. */
export function isDatabaseCapabilitiesNotProvided(issue: SchemaDiffIssue): boolean {
  return issue.explanation?.cause === 'database-capabilities-not-provided';
}

/** The issues a change to the database's schema or to the contract source can fix. */
export function driftIssues(issues: readonly SchemaDiffIssue[]): readonly SchemaDiffIssue[] {
  return issues.filter((issue) => !isDatabaseCapabilitiesNotProvided(issue));
}

/** Whether some issue says the database does not provide what the contract requires. */
export function includesDatabaseCapabilitiesNotProvided(
  issues: readonly SchemaDiffIssue[],
): boolean {
  return issues.some(isDatabaseCapabilitiesNotProvided);
}

/** The spaces whose issues say the database does not provide what their contract requires. While there is one, `db update`, `db init` and `db migrate` refuse the database, so no space in the run gets advice that would change it. */
export function spacesRefusingDatabase(
  issuesBySpace: ReadonlyArray<readonly [space: string, issues: readonly SchemaDiffIssue[]]>,
): readonly string[] {
  return issuesBySpace
    .filter(([, issues]) => includesDatabaseCapabilitiesNotProvided(issues))
    .map(([space]) => space);
}

const REFUSAL_CODE = '`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`';

/** One or more spaces whose contract the database does not provide for. */
export type RefusingSpaces = readonly [string, ...string[]];

export function isRefusingSpaces(spaces: readonly string[]): spaces is RefusingSpaces {
  return spaces.length > 0;
}

function spacesText([first, ...rest]: RefusingSpaces): string {
  const quoted = [first, ...rest].map((space) => `"${space}"`);
  return quoted.length === 1
    ? quoted.join('')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/** Why no space in a refused run gets advice that would change the database, naming the refusal and the spaces whose contract the database does not provide for: this space's own, or the others'. */
export function databaseRefusedWhy(refusedBy: 'this space' | RefusingSpaces): string {
  const changed =
    refusedBy === 'this space'
      ? `the database or the contract is changed as the ${REFUSAL_CODE} refusal for this space says`
      : refusedBy.length === 1
        ? `the database or the contract of space ${spacesText(refusedBy)} is changed as the ${REFUSAL_CODE} refusal for that space says`
        : `the database or the contracts of spaces ${spacesText(refusedBy)} are changed as the ${REFUSAL_CODE} refusals for those spaces say`;
  return `\`db update\`, \`db init\` and \`db migrate\` refuse this database until ${changed}.`;
}

export function issueNodes(
  issues: readonly SchemaDiffIssue[],
  status: 'error' | 'warn',
): TreeNode[] {
  return issues.map((issue) => ({ label: issueLabel(issue), status }));
}

/**
 * The drift, laid out as a tree the engine draws: one root per finding family,
 * one child per element. The engine owns the connectors and the status glyphs,
 * so nothing here carries an escape sequence. A database that does not provide
 * what the contract requires is no drift: the verdict's summary says it.
 */
export function schemaFindingBlocks(inputs: {
  readonly result: VerifyDatabaseSchemaResult;
  readonly unclaimed: readonly string[];
  readonly strict: boolean;
}): readonly Block[] {
  const roots: TreeNode[] = [];
  const issues = driftIssues(inputs.result.schema.issues);
  if (issues.length > 0) {
    roots.push({ label: 'Schema issues', status: 'error', children: issueNodes(issues, 'error') });
  }
  const warnings = inputs.result.schema.warnings?.issues ?? [];
  if (warnings.length > 0) {
    roots.push({
      label: 'Schema warnings',
      status: 'warn',
      children: issueNodes(warnings, 'warn'),
    });
  }
  if (inputs.unclaimed.length > 0) {
    const status = inputs.strict ? 'error' : 'warn';
    roots.push({
      label: 'Unclaimed elements (declared by no contract)',
      status,
      children: inputs.unclaimed.map((name) => ({ label: name, status })),
    });
  }
  return roots.length === 0 ? [] : [{ kind: 'tree', roots }];
}

/**
 * A failed schema-verification verdict as one envelope diagnostic. `error` is
 * the honest severity: the database does not satisfy the contract. It is legal
 * because both commands settle at exit 4 — the engine refuses a
 * severity-`error` diagnostic only on a run that exits 0.
 */
export function schemaVerdictDiagnostic(inputs: {
  readonly result: VerifyDatabaseSchemaResult;
  readonly space: string | undefined;
  /** The spaces whose contract the database does not provide for, in this run. */
  readonly refusingSpaces: readonly string[];
  /** The warnings about what `db update` would delete. They don't fail the check, but the next actions are about them, too. */
  readonly deletedWarnings: readonly SchemaDiffIssue[];
  readonly nextActions: readonly NextAction[];
}): Diagnostic {
  const code = inputs.result.code;
  const dotted = code !== undefined && isStructuredErrorCode(code);
  const { issues } = inputs.result.schema;
  return {
    code: dotted ? code : 'CONTRACT.VERIFY_FAILED',
    severity: 'error',
    summary: inputs.result.summary,
    ...ifDefined('why', schemaVerdictWhy(issues, inputs.refusingSpaces, inputs.deletedWarnings)),
    nextActions: inputs.nextActions,
    meta: {
      ...(inputs.space === undefined ? {} : { spaceId: inputs.space }),
      schemaIssues: issues,
      ...(dotted || code === undefined ? {} : { code }),
    },
  };
}

function schemaVerdictWhy(
  issues: readonly SchemaDiffIssue[],
  refusingSpaces: readonly string[],
  deletedWarnings: readonly SchemaDiffIssue[],
): string | undefined {
  const drift = driftIssues(issues);
  if (drift.length === 0) return undefined;
  if (includesDatabaseCapabilitiesNotProvided(issues)) {
    return `${databaseRefusedWhy('this space')} ${schemaIssuesWhy('The live schema also differs', drift)}`;
  }
  if (isRefusingSpaces(refusingSpaces)) {
    return `${databaseRefusedWhy(refusingSpaces)} ${schemaIssuesWhy('The live schema differs', drift)}`;
  }
  return [
    schemaIssuesWhy('The live schema differs', drift),
    ...(deletedWarnings.length === 0
      ? []
      : [
          schemaIssuesWhy(
            "Beside the application's contract, the database also has, as a warning",
            deletedWarnings,
          ),
        ]),
  ].join(' ');
}

/**
 * How the database may be changed to match the contract: by `db update`, or, when its change policy does not permit `reconcile`, only by migrations. Then `signEarlier` is the `db sign` that signs the contract the database is at.
 */
export type SchemaDriftRecovery =
  | { readonly kind: 'db-update' }
  | { readonly kind: 'migrations'; readonly signEarlier: string };

/**
 * What to do about schema drift, by the causes the issues name. A value the database may hold in a
 * form of its own is fixed in the contract when the two mean the same. Otherwise the database is
 * changed by the one recovery its change policy permits: `db update` where `reconcile` is permitted,
 * else signing the earlier contract it is at or authoring migrations, then `db migrate`. Changing the
 * contract to describe the database is offered when some issue is not one the database may only
 * have stored in its own form, or there is none. An issue whose cause is
 * `in-progress` adds only the advice to wait; other issues still add their own actions.
 * Where `db update` would delete something, deciding whether that may go comes before the command.
 * A run in which the database is refused gets no action for any space: `db update`, `db init` and
 * `db migrate` refuse the database until the database or a contract changes as its refusal says.
 */
export function schemaDriftNextActions(inputs: {
  readonly verb: 'sign' | 'verify';
  readonly contractRef: string | undefined;
  readonly issues: readonly SchemaDiffIssue[];
  readonly recovery: SchemaDriftRecovery;
  readonly databaseRefused: boolean;
  /** Whether `db update` would delete something that only the database has, in the application's contract. It brings every contract up to date, so the question comes before it also when another one failed. */
  readonly dbUpdateDeletes: boolean;
  /** Why `db update` deletes none of the differences, if each is something that only the database has: the control policy of the object excludes it, or it belongs to an extension, whose objects only the extension's migrations change. */
  readonly leftByDbUpdate: 'control-policy' | 'extension' | undefined;
  /** The command line whose `--config` and `--db` the `db update` it advises repeats. */
  readonly invocation: CliInvocation | undefined;
}): readonly NextAction[] {
  const { verb, contractRef, recovery } = inputs;
  if (inputs.databaseRefused) return [];
  const drift = driftIssues(inputs.issues);
  const issues = drift.filter((issue) => issue.explanation?.cause !== 'in-progress');
  const inProgress = issues.length < drift.length;
  const wait = inProgress
    ? [
        chooseAction(
          `Wait until the database has finished what is still in progress, then ${verb} again`,
        ),
      ]
    : [];
  if (inProgress && issues.length === 0) return wait;
  const retryAfterEmit =
    contractRef === undefined
      ? `${verb} again`
      : `${verb} the emitted contract instead of "${contractRef}"`;
  const storedForm = issues.some((issue) => issue.explanation?.cause === 'possibly-equivalent');
  const other =
    issues.length === 0 ||
    issues.some((issue) => issue.explanation?.cause !== 'possibly-equivalent');
  if (inputs.leftByDbUpdate !== undefined) {
    const reason =
      inputs.leftByDbUpdate === 'extension'
        ? 'db update changes this only by a migration of the extension'
        : 'db update leaves this as it is';
    return [
      runCommandAction(
        `${reason}. Without --strict, db verify accepts or only warns about most of what no contract has`,
        cliCommand(inputs.invocation, 'db verify'),
      ),
      chooseAction('Or, if it may go, remove it from the database by hand'),
      chooseAction(
        `Or, if a contract can hold what is there, change the contract source to describe the database as it is, re-run contract emit, then ${retryAfterEmit}`,
      ),
    ];
  }
  const deletes = recovery.kind === 'db-update' && inputs.dbUpdateDeletes;
  const orWhen = [
    'Or',
    ...(storedForm || inProgress ? ['for the other issues'] : []),
    ...(deletes ? ['if a contract can hold what is there'] : []),
  ];
  return [
    ...wait,
    ...(deletes
      ? [
          chooseAction(
            'Decide first whether what only the database has may be deleted, because db update deletes it',
          ),
        ]
      : []),
    ...(storedForm
      ? [
          chooseAction(
            `If the database only stored a value in a form of its own, write it in the contract source as the database stores it, re-run contract emit, then ${retryAfterEmit}`,
          ),
        ]
      : []),
    ...(recovery.kind === 'db-update'
      ? [
          runCommandAction(
            deletes
              ? `If it may be deleted, change the database to match the contract, then ${verb} again`
              : `Change the database to match the contract, then ${verb} again`,
            cliCommand(
              inputs.invocation,
              'db update',
              contractRef === undefined ? [] : ['--to', `"${contractRef}"`],
            ),
          ),
        ]
      : [
          runCommandAction(
            'If the database is at an earlier contract, sign that contract by the directory of the last migration it applied, then run db migrate',
            recovery.signEarlier,
          ),
          chooseAction(
            'Otherwise author migrations that bring the database back onto the migration graph, then run db migrate',
          ),
        ]),
    ...(other
      ? [
          chooseAction(
            `${orWhen.join(', ')}${orWhen.length > 1 ? ',' : ''} change the contract source to describe the database as it is, re-run contract emit, then ${retryAfterEmit}`,
          ),
        ]
      : []),
  ];
}
