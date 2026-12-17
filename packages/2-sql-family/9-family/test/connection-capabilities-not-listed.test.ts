import type {
  ContractConfig,
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import { notOk, ok } from '@internal/utils/result';
import { describe, expect, it } from 'vitest';
import {
  type ConnectionCapabilitiesPlace,
  connectionCapabilitiesNotListed,
  warnWhenNoConnectionCapability,
} from '../src/core/connection-capabilities-not-listed';

const unavailable =
  'Features that need the connection, such as `transaction()`, are unavailable: your contract declares no dependency on any connection capability.';
const otherDriver =
  "If your application connects with another driver, include that driver's list instead.";

describe('connectionCapabilitiesNotListed', () => {
  it('tells a Prisma schema to include the driver list in its capabilities block', () => {
    expect(
      connectionCapabilitiesNotListed('postgresDriver', { kind: 'block' }, 'contract.prisma'),
    ).toEqual({
      code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
      message: `${unavailable} To enable them, add \`+postgresDriver\` to the \`capabilities\` block in your schema. ${otherDriver}`,
      sourceId: 'contract.prisma',
      severity: 'warning',
      data: { member: '+postgresDriver' },
    });
  });

  it('tells a list written in TypeScript to spread the driver list, with its import', () => {
    const place: ConnectionCapabilitiesPlace = {
      kind: 'list',
      where: 'in defineContract',
      module: '@prisma/orm-mysql/contract-builder',
    };

    expect(connectionCapabilitiesNotListed('mysqlDriver', place, 'contract.ts')).toEqual({
      code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
      message: `${unavailable} To enable them, add \`...mysqlDriver\` to requiredCapabilities in defineContract, with its import. ${otherDriver}\n\nimport { mysqlDriver } from '@prisma/orm-mysql/contract-builder';`,
      sourceId: 'contract.ts',
      severity: 'warning',
      data: {
        spread: '...mysqlDriver',
        imports: "import { mysqlDriver } from '@prisma/orm-mysql/contract-builder';",
      },
    });
  });
});

function contractRequiring(requiredCapabilities: readonly string[]): Contract {
  return blindCast<Contract, 'only requiredCapabilities is read'>({ requiredCapabilities });
}

function configLoading(result: Awaited<ReturnType<ContractConfig['source']['load']>>) {
  const config: ContractConfig = {
    source: { format: 'psl', inputs: ['contract.prisma'], load: async () => result },
  };
  return warnWhenNoConnectionCapability(config, 'sqliteDriver', { kind: 'block' }, 'config');
}

async function warningsOf(
  config: ContractConfig,
  resolvedInputs: readonly string[] = ['/abs/contract.prisma'],
): Promise<readonly ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const context = blindCast<ContractSourceContext, 'the wrapper reads only these'>({
    resolvedInputs,
    reportWarning: (diagnostic: ContractSourceDiagnostic) => warnings.push(diagnostic),
  });
  await config.source.load(context);
  return warnings;
}

describe('warnWhenNoConnectionCapability', () => {
  it('warns once at the first input for a contract that requires only database capabilities', async () => {
    const warnings = await warningsOf(configLoading(ok(contractRequiring(['db.returning']))));

    expect(warnings).toEqual([
      expect.objectContaining({
        code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
        sourceId: '/abs/contract.prisma',
      }),
    ]);
  });

  it('warns at the given path when the source resolved no inputs', async () => {
    const warnings = await warningsOf(configLoading(ok(contractRequiring([]))), []);

    expect(warnings).toEqual([expect.objectContaining({ sourceId: 'config' })]);
  });

  it('warns nothing for a contract that requires any connection capability', async () => {
    const warnings = await warningsOf(
      configLoading(ok(contractRequiring(['conn.pipelining', 'db.returning']))),
    );

    expect(warnings).toEqual([]);
  });

  it('warns nothing for a source that is refused', async () => {
    const warnings = await warningsOf(
      configLoading(notOk({ summary: 'refused', diagnostics: [] })),
    );

    expect(warnings).toEqual([]);
  });

  it('keeps the rest of the source', () => {
    const config = configLoading(ok(contractRequiring([])));

    expect(config.source).toMatchObject({ format: 'psl', inputs: ['contract.prisma'] });
  });
});
