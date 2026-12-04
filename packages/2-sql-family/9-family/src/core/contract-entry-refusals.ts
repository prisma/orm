import type { RequiredCapabilitiesFix } from '@internal/sql-contract/required-capabilities';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';

/** The refusal of a Prisma schema the config names by its path alone, without the capabilities the contract requires: `fix` is the line its entry takes. */
export function prismaSchemaPathWithoutCapabilities(
  path: string,
  fix: RequiredCapabilitiesFix,
): StructuredError {
  return structuredError(
    'CONTRACT.ARGUMENT_INVALID',
    `A Prisma schema lists the capabilities it requires in the config. Replace contract: '${path}' with:\n\ncontract: { path: '${path}', ${fix.line} }\n\n${fix.imports}`,
    { meta: { contract: path } },
  );
}

/** The refusal of a config whose `contract` is neither a path nor a contract entry with a string path. */
export function contractNeitherPathNorEntry(
  contract: unknown,
  fix: RequiredCapabilitiesFix,
): StructuredError {
  const found =
    contract === undefined
      ? 'The config names no contract.'
      : `The config's contract is ${describeEntry(contract)}, which is neither a path nor a contract entry.`;
  return structuredError(
    'CONTRACT.ARGUMENT_INVALID',
    `${found} Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or to a Prisma schema's entry:\n\ncontract: { path: './prisma/contract.prisma', ${fix.line} }\n\n${fix.imports}`,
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
      fix: 'Rename the contract to a .ts file, or point `contract` at a Prisma schema: a .prisma file, a folder of them, or a glob.',
      meta: { contract },
    },
  );
}

function describeEntry(entry: unknown): string {
  switch (typeof entry) {
    case 'string':
      return JSON.stringify(entry);
    case 'bigint':
      return `${entry}n`;
    case 'function':
      return 'a function';
    case 'object':
      return entry === null ? 'null' : describeObject(entry);
    default:
      return String(entry);
  }
}

function describeObject(entry: object): string {
  try {
    return JSON.stringify(entry) ?? 'an object';
  } catch {
    return 'an object';
  }
}
