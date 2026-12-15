import { rmSync } from 'node:fs';
import {
  asNamespaceId,
  type Contract,
  type ContractSignatureRecord,
} from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlFamilyInstance,
  DeclaredDatabasePolicies,
  MigrationAccessChange,
  MigrationPlannerResult,
  ResolvedMigrationStatement,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import { join } from 'pathe';
import { vi } from 'vitest';
import { executeDbUpdate } from '../../src/control-api/operations/db-update';
import type { PlanQuestion } from '../../src/control-api/statements/plan-questions';
import type { StatementText } from '../../src/control-api/statements/statement-text';
import { configOfAppSignature } from '../helpers/database-config';
import { createTestProjectDir } from '../utils/test-project-dir';

const TEST_INVOCATION = { cwd: '/work/app', configPath: undefined, dbGiven: false };

const ORIGIN_HASH = 'a'.repeat(64);
export const DESTINATION_HASH = 'b'.repeat(64);
export const app = asNamespaceId('app');

function contractWithModels(storageHash: string, models: readonly string[]): Contract {
  return {
    formatVersion: 1,
    target: 'postgres',
    targetFamily: 'sql',
    storage: { storageHash, tables: {}, namespaces: {} },
    domain: {
      namespaces: {
        app: {
          models: Object.fromEntries(
            models.map((model) => [model, { fields: {}, relations: {}, storage: {} }]),
          ),
        },
      },
    },
  } as unknown as Contract;
}

const origin = contractWithModels(ORIGIN_HASH, ['Profile']);
const destination = contractWithModels(DESTINATION_HASH, ['User']);

const PROFILE = { kind: 'model', namespaceId: app, model: 'Profile' } as const;
export const DROP_PROFILE = { id: 'dropTable.Profile', label: 'Drop table Profile' } as const;
export const DISABLE_RLS = {
  id: 'rowLevelSecurity.public.User.disable',
  label: 'Disable RLS on User',
  operationClass: 'widening',
} as const;
const RENAME = { id: 'renameTable.Profile', label: 'Rename table Profile to User' };

function signatureWith(policies: DeclaredDatabasePolicies | undefined): ContractSignatureRecord {
  return {
    storageHash: ORIGIN_HASH,
    profileHash: '',
    contractJson: null,
    canonicalVersion: null,
    updatedAt: new Date(0),
    appTag: null,
    meta: policies === undefined ? {} : { policies },
    invariants: [],
  };
}

/** Without statements the plan drops `Profile`, and disables row-level security when asked to; a rename answers the drop. */
function plannerMigrations(args: {
  readonly changesAccess: boolean;
  readonly renameChangesAccess: boolean;
  readonly execute: ReturnType<typeof vi.fn>;
}) {
  const accessChanges: MigrationAccessChange[] = args.changesAccess
    ? [{ operationIndex: 1, subject: PROFILE, widens: true }]
    : [];
  return {
    createPlanner: () => ({
      plan: (options: {
        readonly origin: { readonly storageHash: string } | null;
        readonly statements: readonly ResolvedMigrationStatement[];
      }): MigrationPlannerResult =>
        options.statements.length > 0
          ? {
              kind: 'success',
              appliedStatements: options.statements.map((statement) => ({
                statement,
                operationIndexes: [0],
              })),
              dataLoss: [],
              accessChanges: args.renameChangesAccess
                ? [{ operationIndex: 1, subject: PROFILE, widens: true }]
                : [],
              temporaryValues: [],
              plan: {
                targetId: 'postgres',
                origin: options.origin,
                destination: { storageHash: DESTINATION_HASH },
                operations: [
                  { ...RENAME, operationClass: 'widening' },
                  ...(args.renameChangesAccess ? [DISABLE_RLS] : []),
                ],
                renderTypeScript: () => '',
              },
            }
          : {
              kind: 'success',
              appliedStatements: [],
              dataLoss: [
                { operationIndex: 0, subject: PROFILE, loss: 'drop', label: DROP_PROFILE.label },
              ],
              accessChanges,
              temporaryValues: [],
              plan: {
                targetId: 'postgres',
                origin: options.origin,
                destination: { storageHash: DESTINATION_HASH },
                operations: [
                  { ...DROP_PROFILE, operationClass: 'destructive' },
                  ...(args.changesAccess ? [DISABLE_RLS] : []),
                ],
                renderTypeScript: () => '',
              },
            },
    }),
    createRunner: () => ({ execute: args.execute }),
  } as unknown as TargetMigrationsCapability<
    'sql',
    'postgres',
    ControlFamilyInstance<'sql', unknown>
  >;
}

const tempDirs: string[] = [];

/** Removes the project directories the tests made; each test file runs it after each test. */
export function removeTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export async function update(args: {
  readonly policies?: DeclaredDatabasePolicies;
  readonly mode?: 'plan' | 'apply';
  readonly changesAccess?: boolean;
  /** The plan made with a rename disables row-level security. */
  readonly renameChangesAccess?: boolean;
  /** Answers a data-loss question with this rename instead of a delete. */
  readonly answerLossWithRename?: string;
  readonly statements?: readonly StatementText[];
  readonly acceptDataLoss?: boolean;
  readonly acceptAccessChanges?: boolean;
  readonly ref?: NamedRef;
  readonly permitPolicyChange?: boolean;
}) {
  const dir = createTestProjectDir('db-update-data-protection');
  tempDirs.push(dir);
  const migrationsDir = join(dir, 'migrations');
  await writeContractSnapshot(migrationsDir, ORIGIN_HASH, {
    contractJson: origin,
    contractDts: '',
  });
  const execute = vi.fn().mockResolvedValue(
    ok({
      perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
    }),
  );
  const asked: (readonly PlanQuestion[])[] = [];
  const result = await executeDbUpdate({
    invocation: TEST_INVOCATION,
    driver: { close: vi.fn() } as unknown as ControlDriverInstance<'sql', 'postgres'>,
    adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
    familyInstance: {
      familyId: 'sql',
      signatureLocation: 'prisma.signatures',
      readAllSignatures: async () => new Map([['app', signatureWith(args.policies)]]),
      readDatabaseConfig: async () =>
        configOfAppSignature(new Map([['app', signatureWith(args.policies)]])),
      introspect: async () => ({ tables: {} }),
      deserializeContract: (json: unknown) => json as Contract,
      toOperationPreview: () => ({ statements: [] }),
    } as unknown as ControlFamilyInstance<'sql', unknown>,
    contract: destination,
    mode: args.mode ?? 'apply',
    migrations: plannerMigrations({
      changesAccess: args.changesAccess ?? false,
      renameChangesAccess: args.renameChangesAccess ?? false,
      execute,
    }),
    frameworkComponents: [],
    migrationsDir,
    answerQuestions: async (questions) => {
      asked.push(questions);
      return questions.map((question) =>
        question.verbs.includes('allow')
          ? { verb: 'allow', text: question.subject }
          : args.answerLossWithRename === undefined
            ? { verb: 'delete', text: question.subject }
            : { verb: 'rename', text: args.answerLossWithRename },
      );
    },
    targetId: 'postgres',
    statements: args.statements ?? [],
    ...(args.acceptDataLoss === undefined ? {} : { acceptDataLoss: args.acceptDataLoss }),
    ...(args.acceptAccessChanges === undefined
      ? {}
      : { acceptAccessChanges: args.acceptAccessChanges }),
    ...(args.ref === undefined ? {} : { ref: args.ref }),
    ...(args.permitPolicyChange === undefined
      ? {}
      : { permitPolicyChange: args.permitPolicyChange }),
  });
  return { result, executed: execute.mock.calls.length, asked };
}

export const DATA_LOSS_FORBIDDEN = { dataProtection: { dataLoss: 'data-loss-forbidden' } } as const;
export const ACCESS_FORBIDDEN = {
  dataProtection: { accessWidening: 'access-widening-forbidden' },
} as const;
export const KEEP_DATA =
  "This database's data protection policy forbids losing data, so these operations cannot run on it. If a model or field was only renamed, state the rename with --rename <old>:<new>. Otherwise put back in the contract source what these operations remove; then run `{bin} contract emit`; then run `{bin} db update`.";
