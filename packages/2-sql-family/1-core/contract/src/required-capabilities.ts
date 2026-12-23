import type { RequiredCapabilities } from './capability-providers';
import { contractError } from './contract-errors';
import { describeRefusedValue } from './refused-value';

/** The line an author writes to list the capabilities a contract requires, and its import, which a refusal of a missing or empty list shows. */
export interface RequiredCapabilitiesFix {
  readonly line: string;
  readonly imports: string;
  /** Where the line goes, such as `as the contract entry in the config`. Defaults to the `where` given to `requiredCapabilitiesFor`, where the list is written. */
  readonly writeIn?: string;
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

/** The source text of a Prisma schema's `capabilities` block that includes `lists`, the names of the lists a target supplies as mixins, such as `['mysql8_4', 'mysqlDriver']`. */
export function capabilitiesBlockSource(lists: readonly string[]): string {
  return ['capabilities {', ...lists.map((list) => `  +${list}`), '}'].join('\n');
}

/** The refusal of a Prisma schema whose contract lists its required capabilities neither in a `capabilities` block nor in the config: the block to add, including `lists`. */
export function capabilitiesBlockMissing(lists: readonly string[]): string {
  return `State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:\n\n${capabilitiesBlockSource(lists)}`;
}

function refuseList(message: string): never {
  throw contractError('CONTRACT.ARGUMENT_INVALID', message);
}

function withFix(message: string, where: string, fix: RequiredCapabilitiesFix | undefined): string {
  return fix === undefined
    ? message
    : `${message} Write this ${fix.writeIn ?? where}, with its import:\n\n${fix.line}\n\n${fix.imports}`;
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
      `requiredCapabilities ${where} lists ${describeRefusedValue(required[notAKey])}, which is not a capability key. A capability key is a string, such as \`db.returning\`.`,
    );
  }
  return required;
}

/** Where a config entry writes a Prisma schema's list: beside its contract `path` in the config. */
export function besideTheContractPath(path: string): string {
  return `beside the contract path '${path}' in the config`;
}

/**
 * `required`, the list a config entry writes beside the Prisma schema at `path`, refused as `requiredCapabilitiesFor` refuses it. An empty list is refused with the `capabilities` block to add to the schema in its place, including `lists`.
 */
export function requiredCapabilitiesBesideSchemaFor<const Required extends RequiredCapabilities>(
  required: Required,
  path: string,
  lists: readonly string[],
): Required {
  const where = besideTheContractPath(path);
  if (Array.isArray(required) && required.length === 0) {
    refuseList(
      `State the capabilities your contract requires in requiredCapabilities ${where}. The list is empty. List them in a capabilities block in your schema instead: delete requiredCapabilities ${where}, and add this to your schema:\n\n${capabilitiesBlockSource(lists)}`,
    );
  }
  return requiredCapabilitiesFor(required, where);
}
