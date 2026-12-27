import { describeRefusedValue } from '@internal/sql-contract/refused-value';
import { capabilitiesBlockSource } from '@internal/sql-contract/required-capabilities';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';

/** The refusal of a config whose `contract` is neither a path nor a contract entry with a string path. `lists` names the mixins the `capabilities` block it shows includes, such as `['mysql8_4', 'mysqlDriver']`. */
export function contractNeitherPathNorEntry(
  contract: unknown,
  lists: readonly string[],
): StructuredError {
  const found =
    contract === undefined
      ? 'The config names no contract.'
      : `The config's contract is ${describeRefusedValue(contract)}, which is neither a path nor a contract entry.`;
  return structuredError(
    'CONTRACT.ARGUMENT_INVALID',
    `${found} Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or of a Prisma schema, such as contract: './prisma/contract.prisma', whose capabilities block lists the capabilities the contract requires:\n\n${capabilitiesBlockSource(lists)}`,
  );
}

/** The refusal of a TypeScript contract whose entry in the config lists capabilities, which it lists in `defineContract`. */
export function typescriptContractEntryWithCapabilities(path: string): StructuredError {
  return structuredError(
    'CONTRACT.ARGUMENT_INVALID',
    `The TypeScript contract "${path}" lists the capabilities it requires in defineContract. Remove requiredCapabilities from its contract entry in the config.`,
    { meta: { contract: path } },
  );
}

const otherTypescriptExtensions: ReadonlySet<string> = new Set(['.mts', '.cts', '.tsx']);

/** Whether `extension` is a TypeScript file's other than `.ts`, which a config reads neither as a TypeScript contract nor as a Prisma schema. */
export function isOtherTypescriptExtension(extension: string): boolean {
  return otherTypescriptExtensions.has(extension);
}

/** The refusal of a TypeScript contract the config names in a file other than `.ts`, such as `.mts`. */
export function typescriptContractNotTs(targetId: string, contract: string): StructuredError {
  return structuredError(
    'CONFIG.VALIDATION_FAILED',
    `The config for target "${targetId}" cannot read the contract "${contract}".`,
    {
      why: 'A TypeScript contract must be a .ts file.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Rename the contract to a .ts file, or point `contract` at a Prisma schema: a .prisma file or a glob.',
        },
      ],
      meta: { contract },
    },
  );
}
