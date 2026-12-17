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
  type CapabilityListPlace,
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

  it('tells a Prisma 8 schema source built outside the config to add the driver list to its block or to the list it was given', () => {
    expect(
      connectionCapabilitiesNotListed(
        'postgresDriver',
        { kind: 'blockOrSourceOptions', module: '@prisma/orm-postgres/config' },
        'contract.prisma',
      ),
    ).toEqual({
      code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
      message: `${unavailable} To enable them, add the driver's list where your contract's list is written: if you gave the contract source requiredCapabilities, add \`...postgresDriver\` there and \`postgresDriver\` to your import from '@prisma/orm-postgres/config'; otherwise add \`+postgresDriver\` to the \`capabilities\` block in your schema, giving the contract source this package's capabilityMixins if it has none. ${otherDriver}`,
      sourceId: 'contract.prisma',
      severity: 'warning',
      data: {
        member: '+postgresDriver',
        spread: '...postgresDriver',
        module: '@prisma/orm-postgres/config',
      },
    });
  });

  it.each<[string, CapabilityListPlace, string]>([
    [
      'in defineContract',
      { kind: 'defineContract', module: '@prisma/orm-mysql/contract-builder' },
      'in defineContract',
    ],
    [
      'beside the schema path in the config',
      {
        kind: 'besideTheContractPath',
        path: './prisma/contract.prisma',
        module: '@prisma/orm-mysql/config',
      },
      "beside the contract path './prisma/contract.prisma' in the config",
    ],
    [
      'in the options of the call that builds the source',
      {
        kind: 'sourceOptions',
        source: "prisma7Schema('prisma/schema.prisma')",
        module: '@prisma/orm-mysql/config',
      },
      "in the options of prisma7Schema('prisma/schema.prisma')",
    ],
  ])(
    'tells a list written %s to spread the driver list and import it from the module the file already imports',
    (_, place, where) => {
      const module = 'module' in place ? place.module : '';
      expect(connectionCapabilitiesNotListed('mysqlDriver', place, 'contract.ts')).toEqual({
        code: 'CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED',
        message: `${unavailable} To enable them, add \`...mysqlDriver\` to requiredCapabilities ${where}, and \`mysqlDriver\` to your import from '${module}'. ${otherDriver}`,
        sourceId: 'contract.ts',
        severity: 'warning',
        data: { spread: '...mysqlDriver', module },
      });
    },
  );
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
