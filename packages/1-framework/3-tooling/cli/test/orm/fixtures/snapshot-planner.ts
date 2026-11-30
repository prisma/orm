import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';

const SQL_POSTGRES = { familyId: 'sql', targetId: 'postgres', version: '1.0.0' };

/**
 * Config sections whose target plans offline, as the snapshot store's writers plan from the
 * snapshot they would replace: with `asks`, every plan asks about a removed model. `plan` replaces
 * the planner's result, and `deserializeContract` the family's.
 */
export function offlinePlannerSections(
  asks: boolean,
  overrides: {
    readonly plan?: () => unknown;
    readonly deserializeContract?: (json: unknown) => unknown;
  } = {},
): Record<string, unknown> {
  return {
    family: {
      ...SQL_POSTGRES,
      kind: 'family',
      id: 'sql',
      emission: {},
      create: () => ({
        deserializeContract: overrides.deserializeContract ?? ((json: unknown) => json),
      }),
    },
    target: {
      ...SQL_POSTGRES,
      kind: 'target',
      id: 'postgres',
      create: () => ({}),
      migrations: {
        contractToSchema: () => ({}),
        createPlanner: () => ({
          plan:
            overrides.plan ??
            (() => ({
              kind: 'success',
              dataLoss: asks
                ? [
                    {
                      operationIndex: 0,
                      loss: 'drop',
                      label: 'Delete every row of "accounts"',
                      subject: { kind: 'model', namespaceId: 'app', model: 'Account' },
                    },
                  ]
                : [],
              accessChanges: [],
              temporaryValues: [],
              appliedStatements: [],
              plan: { operations: [], renderTypeScript: () => '' },
            })),
        }),
      },
    },
    adapter: { ...SQL_POSTGRES, kind: 'adapter', id: 'pg', create: () => ({}) },
  };
}

/** A contract of `storageHash` with no domain, for the target the sections above describe. */
export function targetedContractJson(storageHash: string): Record<string, unknown> {
  return {
    formatVersion: 1,
    target: 'postgres',
    targetFamily: 'sql',
    models: {},
    storage: { storageHash, namespaces: {} },
  };
}

/** A snapshot of another contract of `storageHash`, one that names model `Account`. */
export const EARLIER_CONTRACT_DTS = '// earlier\nexport type Contract = { account: true };\n';

export async function seedEarlierSnapshot(migrationsDir: string, storageHash: string) {
  await writeContractSnapshot(migrationsDir, storageHash, {
    contractJson: {
      ...targetedContractJson(storageHash),
      domain: { namespaces: { app: { models: { Account: {} } } } },
    },
    contractDts: EARLIER_CONTRACT_DTS,
  });
}
