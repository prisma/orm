import type { RequiredCapabilities } from './capability-providers';
import { contractError } from './contract-errors';

/** The line an author writes to list the capabilities a contract requires, and its import, which a refusal of a missing or empty list shows. */
export interface RequiredCapabilitiesFix {
  readonly line: string;
  readonly imports: string;
}

/** The fix that lists `lists`, the names of lists `module` exports, such as `['mysql8_4', 'mysqlDriver']` from `@prisma/orm-mysql/config`. */
export function requiredCapabilitiesFix(
  module: string,
  lists: readonly string[],
): RequiredCapabilitiesFix {
  return {
    line: `requiredCapabilities: [${lists.map((list) => `...${list}`).join(', ')}]`,
    imports: `import { ${lists.join(', ')} } from '${module}';`,
  };
}

/** The refusal of a Prisma schema the config names by its path alone, without the capabilities the contract requires: `fix` is the line its entry takes. */
export function prismaSchemaPathWithoutCapabilities(
  path: string,
  fix: RequiredCapabilitiesFix,
): Error {
  return contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `A Prisma schema lists the capabilities it requires in the config. Replace contract: '${path}' with:\n\ncontract: { path: '${path}', ${fix.line} }\n\n${fix.imports}`,
    { meta: { contract: path } },
  );
}

/** The refusal of a config whose `contract` is neither a path nor a contract entry with a string path. */
export function contractNeitherPathNorEntry(
  contract: unknown,
  fix: RequiredCapabilitiesFix,
): Error {
  const found =
    contract === undefined
      ? 'The config names no contract.'
      : `The config's contract is ${describeEntry(contract)}, which is neither a path nor a contract entry.`;
  return contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `${found} Set contract to the path of a TypeScript contract, such as contract: './prisma/contract.ts', or to a Prisma schema's entry:\n\ncontract: { path: './prisma/contract.prisma', ${fix.line} }\n\n${fix.imports}`,
  );
}

/** The refusal of a TypeScript contract whose entry in the config lists capabilities, which it lists in `defineContract`. */
export function typescriptContractEntryWithCapabilities(path: string): Error {
  return contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `The TypeScript contract "${path}" lists the capabilities it requires in defineContract. Remove requiredCapabilities from its contract entry in the config.`,
    { meta: { contract: path } },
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

function refuseList(message: string): never {
  throw contractError('CONTRACT.ARGUMENT_INVALID', message);
}

function withFix(message: string, where: string, fix: RequiredCapabilitiesFix | undefined): string {
  return fix === undefined
    ? message
    : `${message} Write this ${where}, with its import:\n\n${fix.line}\n\n${fix.imports}`;
}

/**
 * `required`, refusing a list that is missing, empty, not a list, or holds an entry that is not a string. `where` names where the author writes the list, for the refusal, and `fix`, when given, is the line to write there, which the refusal of a missing or empty list shows.
 */
export function requiredCapabilitiesFor<const Required extends RequiredCapabilities>(
  required: Required | undefined,
  where: string,
  fix?: RequiredCapabilitiesFix,
): Required {
  if (required === undefined) {
    refuseList(
      withFix(
        `State the capabilities your contract requires in requiredCapabilities ${where}. The list is missing.`,
        where,
        fix,
      ),
    );
  }
  if (!Array.isArray(required)) {
    refuseList(
      `requiredCapabilities ${where} is not a list. State the capabilities your contract requires as a list of capability keys.`,
    );
  }
  if (required.length === 0) {
    refuseList(
      withFix(
        `State the capabilities your contract requires in requiredCapabilities ${where}. The list is empty.`,
        where,
        fix,
      ),
    );
  }
  const notAKey = required.findIndex((key) => typeof key !== 'string');
  if (notAKey >= 0) {
    refuseList(
      `requiredCapabilities ${where} lists ${describeEntry(required[notAKey])}, which is not a capability key. A capability key is a string, such as \`db.returning\`.`,
    );
  }
  return required;
}
